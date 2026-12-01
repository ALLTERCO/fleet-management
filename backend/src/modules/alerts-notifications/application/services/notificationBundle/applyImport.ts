import {tuning} from '../../../../../platform/config/tuning';
import {
    readKey,
    readName,
    readObjects,
    readString
} from '../../utils/notificationBundle/bundleReaders';
import {mapVirtualResourceSelectors} from '../../utils/notificationBundle/virtualSelectors';
import {
    type StoredOnCallSchedule,
    setOnCallSchedule
} from '../notification/OnCallScheduleStore';
import {
    type StoredRoutingPolicy,
    setRoutingPolicy
} from '../notification/RoutingPolicyStore';
import {addEndToNewOpenEndedMutes} from '../notification/silenceLimits';
import {type StoredBundleChannel, setBundleChannel} from './channelModel';
import {
    type BundleImportConflict,
    type BundleImportOperation,
    type BundleImportWarning,
    planNotificationBundleImport
} from './planImport';

import type {ChannelProvider} from '../../../../../types/api/channel';
import type {OrganizationIntegrationConfigFacade} from '../../../../organization/public/facade/organization.integrationConfig.facade';
import type {ImportMappingResult} from '../alert/virtualDeviceAlerts';
import type {NotificationBundle} from './schema';

export interface BundleApplyResult {
    bundle: NotificationBundle;
    operations: BundleImportOperation[];
    applied: BundleImportOperation[];
    skipped: BundleImportOperation[];
    warnings: BundleImportWarning[];
    conflicts: BundleImportConflict[];
}

export interface BundleApplyDependencies {
    setBundleChannel: typeof setBundleChannel;
    setRoutingPolicy: typeof setRoutingPolicy;
    setOnCallSchedule: typeof setOnCallSchedule;
}

type ChannelApplyOutcome = 'applied' | 'skipped' | 'destination_changed';

const defaultDependencies: BundleApplyDependencies = {
    setBundleChannel,
    setRoutingPolicy,
    setOnCallSchedule
};

export async function applyNotificationBundleImport(
    input: {
        organizationId: string;
        bundle: unknown;
        existingChannels: StoredBundleChannel[];
        existingRoutingPolicies: StoredRoutingPolicy[];
        existingOnCallSchedules: StoredOnCallSchedule[];
        channelMappings: Record<string, number>;
        virtualSubjectMappings?: Record<string, ImportMappingResult>;
    },
    integrationConfig: OrganizationIntegrationConfigFacade,
    dependencies: BundleApplyDependencies = defaultDependencies
): Promise<BundleApplyResult> {
    const planned = planNotificationBundleImport(input);
    const applied: BundleImportOperation[] = [];
    const skipped: BundleImportOperation[] = [];
    const warnings = [...planned.warnings];

    for (const operation of planned.operations) {
        if (operation.conflicts.length > 0) {
            skipped.push(operation);
            continue;
        }
        if (operation.resourceType === 'channel') {
            const outcome = await applyChannel(
                input,
                operation,
                integrationConfig,
                dependencies
            );
            if (outcome === 'applied') {
                applied.push(operation);
                continue;
            }
            skipped.push(operation);
            if (outcome === 'destination_changed') {
                warnings.push({
                    path: `channels.${operation.key}`,
                    message:
                        'Not imported: the bundle changes where this channel sends. Change it with Channel.Update, which asks for its secrets again.'
                });
            }
            continue;
        }
        if (operation.resourceType === 'routing_policy') {
            warnings.push(
                ...(await applyRoutingPolicy(input, operation, dependencies))
            );
            applied.push(operation);
            continue;
        }
        if (operation.resourceType === 'on_call_schedule') {
            await applyOnCallSchedule(input, operation, dependencies);
            applied.push(operation);
            continue;
        }
        skipped.push(operation);
    }

    return {
        bundle: planned.bundle,
        operations: planned.operations,
        applied,
        skipped,
        warnings,
        conflicts: planned.conflicts
    };
}

async function applyRoutingPolicy(
    input: {
        organizationId: string;
        bundle: unknown;
        existingChannels: StoredBundleChannel[];
        existingRoutingPolicies: StoredRoutingPolicy[];
        channelMappings: Record<string, number>;
        virtualSubjectMappings?: Record<string, ImportMappingResult>;
    },
    operation: BundleImportOperation,
    dependencies: BundleApplyDependencies
): Promise<BundleImportWarning[]> {
    const policy = findBundleObject(
        planNotificationBundleImport({
            bundle: input.bundle,
            existingChannels: input.existingChannels,
            existingRoutingPolicies: input.existingRoutingPolicies,
            existingOnCallSchedules: [],
            channelMappings: input.channelMappings,
            virtualSubjectMappings: input.virtualSubjectMappings
        }).bundle.routingPolicies,
        operation.key
    );
    if (!policy) return [];
    const existing = input.existingRoutingPolicies.find(
        (row) => row.name === readName(policy, operation.key)
    );
    const mutes = addEndToNewOpenEndedMutes(
        readArray(policy.muteWindows),
        existing?.muteWindows ?? [],
        tuning.alert.silenceMaxDays
    );
    const silences = addEndToNewOpenEndedMutes(
        readArray(policy.silences),
        existing?.runtimeSilences ?? [],
        tuning.alert.silenceMaxDays
    );
    await dependencies.setRoutingPolicy({
        organizationId: input.organizationId,
        stored: existing,
        policyId: existing?.id,
        // Bundle parent ids are bundle-local; an update keeps the stored tree.
        parentPolicyId: existing?.parentPolicyId ?? null,
        name: readName(policy, operation.key),
        sortOrder: readNumber(policy.sortOrder) ?? 0,
        labelMatchers: readArray(policy.labelMatchers),
        severityMatchers: readStringArray(policy.severityMatchers),
        resourceSelectors: mapVirtualResourceSelectors(
            readArray(policy.resourceSelectors),
            input.virtualSubjectMappings ?? {}
        ),
        contactPoints: readContactPoints(policy),
        groupingKeys: readStringArray(policy.groupingKeys),
        muteWindows: mutes.entries,
        runtimeSilences: silences.entries,
        inhibitionRules: readArray(policy.inhibitionRules),
        escalationStages: readArray(policy.escalationStages),
        enabled: readBoolean(policy.enabled) ?? true
    });
    return [
        ...mutes.converted.map((index) =>
            endAddedWarning(operation, 'muteWindows', index)
        ),
        ...silences.converted.map((index) =>
            endAddedWarning(operation, 'silences', index)
        )
    ];
}

function endAddedWarning(
    operation: BundleImportOperation,
    field: string,
    index: number
): BundleImportWarning {
    return {
        path: `routingPolicies.${operation.key}.${field}.${index}`,
        code: 'silence_end_added',
        message: `This entry had a start and no end. It was imported with an end ${tuning.alert.silenceMaxDays} days after its start.`
    };
}

async function applyOnCallSchedule(
    input: {
        organizationId: string;
        bundle: unknown;
        existingOnCallSchedules: StoredOnCallSchedule[];
    },
    operation: BundleImportOperation,
    dependencies: BundleApplyDependencies
): Promise<void> {
    const schedule = findBundleObject(
        planNotificationBundleImport({
            bundle: input.bundle,
            existingRoutingPolicies: [],
            existingOnCallSchedules: input.existingOnCallSchedules
        }).bundle.onCallSchedules,
        operation.key
    );
    if (!schedule) return;
    const existing = input.existingOnCallSchedules.find(
        (row) => row.name === readName(schedule, operation.key)
    );
    await dependencies.setOnCallSchedule({
        organizationId: input.organizationId,
        scheduleId: existing?.id,
        name: readName(schedule, operation.key),
        timezone: readString(schedule.timezone) ?? 'UTC',
        rotationRules: readArray(schedule.rotationRules),
        overrides: readArray(schedule.overrides),
        target: readObject(schedule.target),
        enabled: readBoolean(schedule.enabled) ?? true
    });
}

async function applyChannel(
    input: {
        organizationId: string;
        bundle: unknown;
        existingChannels: StoredBundleChannel[];
        existingRoutingPolicies: StoredRoutingPolicy[];
        existingOnCallSchedules: StoredOnCallSchedule[];
        channelMappings: Record<string, number>;
        virtualSubjectMappings?: Record<string, ImportMappingResult>;
    },
    operation: BundleImportOperation,
    integrationConfig: OrganizationIntegrationConfigFacade,
    dependencies: BundleApplyDependencies
): Promise<ChannelApplyOutcome> {
    if (operation.action === 'unsupported') return 'skipped';
    const channel = findBundleObject(
        planNotificationBundleImport({
            bundle: input.bundle,
            existingChannels: input.existingChannels,
            existingRoutingPolicies: [],
            existingOnCallSchedules: [],
            channelMappings: input.channelMappings
        }).bundle.channels,
        operation.key
    );
    if (!channel) return 'skipped';
    const name = readName(channel, operation.key);
    const channelId =
        input.channelMappings[operation.key] ?? input.channelMappings[name];
    if (!channelId) return 'skipped';
    const existing = input.existingChannels.find((row) => row.name === name);
    const targetId = existing?.id ?? channelId;
    const provider = providerOfChannel(input.existingChannels, targetId);
    const config = readObject(channel.config);
    // Only Channel.Update may repoint a channel, because it drops the secrets.
    const stored = input.existingChannels.find((row) => row.id === targetId);
    if (
        integrationConfig.destinationDiffers({
            provider,
            current: stored?.config,
            next: config
        })
    ) {
        return 'destination_changed';
    }
    await dependencies.setBundleChannel(
        {
            organizationId: input.organizationId,
            channelId: targetId,
            name,
            provider,
            config
        },
        integrationConfig
    );
    return 'applied';
}

// The provider decides which config schema the row must satisfy, and a channel
// can never change provider. Importing into a row we cannot identify would mean
// writing a config nothing validated.
function providerOfChannel(
    existingChannels: StoredBundleChannel[],
    channelId: number
): ChannelProvider {
    const row = existingChannels.find((channel) => channel.id === channelId);
    if (!row) {
        throw new Error(
            `bundle import targets unknown channel id ${channelId}`
        );
    }
    return row.type as ChannelProvider;
}

function findBundleObject(
    values: unknown[] | undefined,
    key: string
): Record<string, unknown> | null {
    return readObjects(values).find((value) => readKey(value) === key) ?? null;
}

function readContactPoints(policy: Record<string, unknown>): unknown[] {
    const explicit = readArray(policy.contactPoints);
    if (explicit.length > 0) return explicit;
    return readStringArray(policy.contactPointIds).map((id) => ({
        type: 'destination_group',
        id
    }));
}

function readArray(value: unknown): unknown[] {
    return Array.isArray(value) ? value : [];
}

function readStringArray(value: unknown): string[] {
    return readArray(value).filter(
        (entry): entry is string => typeof entry === 'string'
    );
}

function readObject(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

function readNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readBoolean(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
}
