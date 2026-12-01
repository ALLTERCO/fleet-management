// Side-effect-free preview of a (possibly unsaved) alert rule.
// Walks devices in the caller's org, synthesizes a device_status_changed
// event per device, runs the live evaluator + scope matcher, returns
// subjects that WOULD fire right now. No DB writes, no delivery, no
// inbox entries. Caps via FM_ALERT_PREVIEW_MAX_{DEVICES,MATCHES}.

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {ALERT_RULE_KIND_DESCRIPTOR_BY_KEY} from '../../../../../types/api/alert';
import {DevicesEventsFacade} from '../../../../devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '../../../../devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '../../../../devices/public/facade/devices.registry.facade';
import {VirtualDevicesReadsFacade} from '../../../../virtual-devices/public/facade/virtualDevices.reads.facade';
import {buildDeviceOfflineMatch} from '../../utils/alert/evaluators/deviceOffline';
import {matchesScope} from '../../utils/alert/scope';
import {offlineForSecOf} from '../AlertEngine';
import {
    deviceSnapshotFromStoredRow,
    promotedComponentsByGateway,
    storedDeviceSnapshots
} from './deviceSnapshots';
import {Evaluators} from './evaluators';
import {bluetoothDevicesForPresence, deviceReachability} from './reachability';
import {collectEntityIds} from './signals';
import {storedDevicePresence} from './storedPresence';
import {SubjectMembershipResolver} from './subjectForEvent';
import {
    attachVirtualRoleContext,
    enrichVirtualAlertMatch
} from './virtualDeviceAlerts';

import type {LiveDevice} from '../../../../devices/public/types/devices.device.types';
import type {LoadedAlertRule, MatchResult} from '../../utils/alert/types';

export interface PreviewMatch {
    subject: MatchResult['subject'];
    title: string;
    message: string;
    severity: string;
    fingerprint: string;
    context: Record<string, unknown>;
}

export interface PreviewResult {
    matches: PreviewMatch[];
    matchCount: number;
    scanned: number;
    supportedKind: boolean;
    truncated: boolean;
    note: string | null;
}

/** Evaluator trigger kinds that are replayable from current device state. */
const STATUS_BASED_TRIGGER = 'device_status_changed';

export interface PreviewInputs {
    organizationId: string;
    rule: LoadedAlertRule;
    /** Optional allowlist from CommandSender.filterAccessibleDevices. */
    accessibleDeviceIds?: Set<string>;
}

/** What the rule preview offers its takers: the subjects a rule would fire for right now in one org. */
export interface RulePreviewContract {
    previewRuleAgainstOrg(inputs: PreviewInputs): Promise<PreviewResult>;
}

/** Side-effect-free preview of a (possibly unsaved) alert rule against one org. */
@Injectable()
export class RulePreview implements RulePreviewContract {
    public constructor(
        private readonly subjects: SubjectMembershipResolver,
        private readonly evaluators: Evaluators,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly virtualDevicesReads: VirtualDevicesReadsFacade,
        private readonly devicesReads: DevicesReadsFacade
    ) {}

    private storedRows(organizationId: string) {
        return storedDeviceSnapshots(
            organizationId,
            this.devicesRegistry,
            this.virtualDevicesReads
        );
    }

    private isStatusBased(rule: LoadedAlertRule): boolean {
        const evaluator = this.evaluators.getEvaluator(rule.kind);
        return evaluator?.triggerKinds.includes(STATUS_BASED_TRIGGER) ?? false;
    }

    private previewOffline(inputs: PreviewInputs): Promise<PreviewResult> {
        return previewOfflineRule(
            inputs,
            this.subjects,
            this.devicesRegistry,
            this.virtualDevicesReads,
            this.devicesReads
        );
    }

    public async previewRuleAgainstOrg(
        inputs: PreviewInputs
    ): Promise<PreviewResult> {
        const {organizationId, rule, accessibleDeviceIds} = inputs;
        if (rule.kind === 'device_offline') {
            return this.previewOffline({
                organizationId,
                rule,
                accessibleDeviceIds
            });
        }

        if (!this.isStatusBased(rule)) {
            const descriptor = ALERT_RULE_KIND_DESCRIPTOR_BY_KEY[rule.kind];
            return {
                matches: [],
                matchCount: 0,
                scanned: 0,
                supportedKind: false,
                truncated: false,
                note:
                    descriptor?.evaluationMode === 'event'
                        ? `Preview is not available for event-driven rule kind '${rule.kind}'. Fires only on future runtime events.`
                        : `Preview is not available for rule kind '${rule.kind}'.`
            };
        }

        const evaluator = this.evaluators.getEvaluator(rule.kind);
        if (!evaluator) {
            return {
                matches: [],
                matchCount: 0,
                scanned: 0,
                supportedKind: false,
                truncated: false,
                note: `No evaluator registered for rule kind '${rule.kind}'.`
            };
        }

        const maxDevices = envInt('FM_ALERT_PREVIEW_MAX_DEVICES', 5000);
        const maxMatches = envInt('FM_ALERT_PREVIEW_MAX_MATCHES', 200);

        const matches: PreviewMatch[] = [];
        const seenFingerprints = new Set<string>();
        let matchCount = 0;
        let scanned = 0;
        let truncated = false;

        const ruleUsesMemberships =
            (rule.scope.groupIds?.length ?? 0) > 0 ||
            (rule.scope.locationIds?.length ?? 0) > 0 ||
            (rule.scope.tagIds?.length ?? 0) > 0;

        const currentDevices: LiveDevice[] = [];
        const seenDeviceIds = new Set<string>();
        for (const device of this.devicesRegistry.getAll()) {
            if (
                this.devicesEvents.getDeviceOrg(device.shellyID) !==
                organizationId
            ) {
                continue;
            }
            seenDeviceIds.add(device.shellyID);
            currentDevices.push(device);
        }
        const storedRows = await this.storedRows(organizationId);
        const promoted = promotedComponentsByGateway(storedRows);
        for (const row of storedRows) {
            if (seenDeviceIds.has(row.external_id)) continue;
            currentDevices.push(deviceSnapshotFromStoredRow(row));
        }

        for (const device of currentDevices) {
            if (scanned >= maxDevices) {
                truncated = true;
                break;
            }
            if (
                accessibleDeviceIds !== undefined &&
                !accessibleDeviceIds.has(device.shellyID)
            ) {
                continue;
            }
            scanned++;

            // Resolve the full membership axes (group + location + tag) the same
            // way the live and device_offline paths do, so location/tag-scoped
            // rules preview correctly. Skip the lookup when the rule needs no
            // membership axis (device/component/wildcard scope) — resolver is
            // cached, so repeat previews stay cheap.
            const subject = ruleUsesMemberships
                ? await this.subjects.resolveSubjectForEvent(
                      {
                          kind: 'device_status_changed',
                          organizationId,
                          shellyID: device.shellyID,
                          device,
                          status: (device as LiveDevice).status ?? {}
                      },
                      PostgresProvider.callMethod
                  )
                : {
                      shellyID: device.shellyID,
                      entityIds: collectEntityIds(device)
                  };

            if (!matchesScope(rule.scope, subject)) {
                continue;
            }

            const promotedAway = promoted.get(device.shellyID);
            const event = {
                kind: 'device_status_changed' as const,
                organizationId,
                shellyID: device.shellyID,
                device,
                status: (device as LiveDevice).status ?? {},
                ...(promotedAway ? {promotedAway} : {})
            };
            const results = evaluator.matchAll
                ? evaluator.matchAll(event, rule, {preview: true})
                : [evaluator.match(event, rule, {preview: true})].filter(
                      (m): m is NonNullable<typeof m> => m !== null
                  );

            for (const rawResult of results) {
                const contextualResult = attachVirtualRoleContext(
                    rawResult,
                    event
                );
                const result = await enrichVirtualAlertMatch(
                    organizationId,
                    contextualResult
                );
                if (seenFingerprints.has(result.fingerprintV2)) continue;
                seenFingerprints.add(result.fingerprintV2);
                matchCount++;

                if (matches.length < maxMatches) {
                    matches.push({
                        subject: result.subject,
                        title: result.title,
                        message: result.message,
                        severity: result.severity ?? rule.severity,
                        fingerprint: result.fingerprintV2,
                        context: result.context ?? {}
                    });
                } else {
                    truncated = true;
                }
            }
        }

        return {
            matches,
            matchCount,
            scanned,
            supportedKind: true,
            truncated,
            note: null
        };
    }
}

async function previewOfflineRule(
    inputs: PreviewInputs,
    subjects: SubjectMembershipResolver,
    devicesRegistry: DevicesRegistryFacade,
    virtualDevicesReads: VirtualDevicesReadsFacade,
    devicesReads: DevicesReadsFacade
): Promise<PreviewResult> {
    const {organizationId, rule, accessibleDeviceIds} = inputs;
    const maxDevices = envInt('FM_ALERT_PREVIEW_MAX_DEVICES', 5000);
    const maxMatches = envInt('FM_ALERT_PREVIEW_MAX_MATCHES', 200);
    const matches: PreviewMatch[] = [];
    let matchCount = 0;
    let scanned = 0;
    let truncated = false;
    let noData = 0;
    const now = Date.now();
    const requiredOfflineSec = offlineForSecOf(rule);
    const presence = await storedDevicePresence(organizationId);
    const bluetooth = await bluetoothDevicesForPresence(
        organizationId,
        presence,
        virtualDevicesReads
    );

    for (const row of presence) {
        if (scanned >= maxDevices) {
            truncated = true;
            break;
        }
        const shellyID = row.external_id;
        if (accessibleDeviceIds && !accessibleDeviceIds.has(shellyID)) continue;
        scanned++;

        const live = devicesRegistry.getDevice(shellyID);
        const subject = await subjects.resolveSubjectForEvent(
            {kind: 'device_offline', organizationId, shellyID, device: live},
            PostgresProvider.callMethod
        );
        if (!matchesScope(rule.scope, subject)) continue;
        const reach = deviceReachability({
            row,
            live,
            bluetooth: bluetooth.get(shellyID),
            collector: devicesRegistry,
            virtualDevicesReads,
            devicesReads,
            offlineForSec: requiredOfflineSec,
            now
        });
        if (reach.state === 'online') continue;
        if (reach.state === 'unknown') {
            noData++;
            continue;
        }

        const pending = reach.state === 'silent';
        const match = buildDeviceOfflineMatch(
            rule.id,
            rule.name,
            shellyID,
            row.name ?? (live?.info?.name as string | undefined),
            {
                offlineSince: new Date(reach.lastSeenMs).toISOString(),
                offlineForSec: requiredOfflineSec ?? undefined,
                reason: reach.reason,
                pending,
                remainingSec: pending
                    ? Math.ceil((reach.dueAtMs - now) / 1000)
                    : 0
            }
        );
        matchCount++;
        if (matches.length < maxMatches) {
            matches.push({
                subject: match.subject,
                title: match.title,
                message: match.message,
                severity: match.severity ?? rule.severity,
                fingerprint: match.fingerprintV2,
                context: match.context ?? {}
            });
        } else {
            truncated = true;
        }
    }

    return {
        matches,
        matchCount,
        scanned,
        supportedKind: true,
        truncated,
        note:
            noData > 0
                ? `${noData} device(s) had no stored last-seen timestamp and were treated as no data.`
                : null
    };
}
