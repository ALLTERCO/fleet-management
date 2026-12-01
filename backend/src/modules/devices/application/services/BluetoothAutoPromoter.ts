import {Injectable} from '@nestjs/common';

import {recordBluReconcileRun} from '../../../../platform/observability/services/bluReconcileTimings';
import {ObservabilityRecorder} from '../../../../platform/observability/services/observabilityRecorder.service';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {
    BluChildRuntimeHolder,
    type ChildReconcileActions
} from './bluChildReconcile';
import * as EventDistributor from './EventDistributor';
import * as bluetoothPromotion from './ports/bluetoothPromotion.slot';

import type {DeviceInventorySource} from './EventDistributor';

// Pure BLU decision helpers now live in the model leaf (model/bluChildReconcile)
// to break the ShellyDevice → promoter import cycle. Re-exported here so existing
// importers and unit tests keep resolving them from this module.
export {
    bluChildFingerprint,
    bluIdentityKeysOf,
    type ChildReconcilePlan,
    hasUnpromotedBluChild,
    isBluIdentityKey,
    planChildReconcile,
    reconcileBluChildren
} from './bluChildReconcile';

export type {ChildReconcileActions};

const BT_SOURCE: DeviceInventorySource = 'bluetooth';

interface PromotionOutcome {
    externalId: string;
    created: boolean;
    changed: boolean;
    /** Other gateways whose cached status routes this change made wrong. */
    staleRouteGatewayExternalIds?: readonly string[];
}

interface RemovalOutcome {
    /** Gateways whose cached status routes still list the removed device. */
    staleRouteGatewayExternalIds: readonly string[];
}

// Seam so the promote/demote decisions are unit-testable without a DB or the
// event bus. Production values wire the real repository + EventDistributor.
export interface AutoPromoteDeps {
    getDeviceOrg: (shellyID: string) => string | undefined;
    listCandidates: (
        orgId: string,
        gatewayExternalId: string
    ) => Promise<{
        items: ReadonlyArray<{componentKey: string; alreadyPromoted: boolean}>;
    }>;
    promote: (
        orgId: string,
        gatewayExternalId: string,
        componentKey: string,
        makePrimary: boolean
    ) => Promise<PromotionOutcome>;
    promoteBatch?: (
        orgId: string,
        gatewayExternalId: string,
        componentKeys: readonly string[]
    ) => Promise<Array<PromotionOutcome & {componentKey: string}>>;
    resolveExternalId: (
        orgId: string,
        gatewayExternalId: string,
        componentKey: string
    ) => Promise<string | null>;
    remove: (
        orgId: string,
        externalId: string
    ) => Promise<RemovalOutcome | undefined>;
    emitCreated: (
        externalId: string,
        orgId: string,
        gatewayExternalId: string
    ) => void;
    emitUpdated: (
        externalId: string,
        orgId: string,
        gatewayExternalId: string,
        staleRouteGatewayExternalIds?: readonly string[]
    ) => void;
    emitDeleted: (
        externalId: string,
        orgId: string,
        gatewayExternalId: string,
        staleRouteGatewayExternalIds?: readonly string[]
    ) => void;
}

interface GatewayPassOutcome {
    componentKey: string;
    device: {externalId: string};
    created: boolean;
    changed: boolean;
    staleRouteGatewayExternalIds?: readonly string[];
}

export interface GatewayPassPorts {
    promote: (
        orgId: string,
        gatewayExternalId: string,
        componentKeys: readonly string[]
    ) => Promise<GatewayPassOutcome[]>;
    invalidateAccess: (orgId: string, externalIds: readonly string[]) => void;
}

const defaultPassPorts: GatewayPassPorts = {
    promote: bluetoothPromotion.promoteBluetoothGatewayChildren,
    invalidateAccess: (orgId, externalIds) =>
        EventDistributor.invalidateOrganizationInventory({orgId, externalIds})
};

// A pass writes BLU devices and transports, never grants or virtual bindings,
// so only membership-keyed caches move, and only when a row changed.
export async function promoteGatewayPass(
    input: {
        orgId: string;
        gatewayExternalId: string;
        componentKeys: readonly string[];
    },
    overrides: Partial<GatewayPassPorts> = {}
): Promise<Array<PromotionOutcome & {componentKey: string}>> {
    const ports = {...defaultPassPorts, ...overrides};
    const outcomes = await ports.promote(
        input.orgId,
        input.gatewayExternalId,
        input.componentKeys
    );
    const changed = outcomes
        .filter((outcome) => outcome.created || outcome.changed)
        .map((outcome) => outcome.device.externalId);
    if (changed.length > 0) ports.invalidateAccess(input.orgId, changed);
    return outcomes.map((outcome) => ({
        componentKey: outcome.componentKey,
        externalId: outcome.device.externalId,
        created: outcome.created,
        changed: outcome.changed,
        staleRouteGatewayExternalIds: outcome.staleRouteGatewayExternalIds
    }));
}

const defaultDeps: AutoPromoteDeps = {
    getDeviceOrg: EventDistributor.getDeviceOrg,
    listCandidates: bluetoothPromotion.listBluetoothPromotionCandidates,
    promote: (orgId, gatewayExternalId, componentKey, makePrimary) =>
        bluetoothPromotion.promoteBluetoothChild(orgId, {
            gatewayExternalId,
            componentKey,
            makePrimary
        }),
    promoteBatch: (orgId, gatewayExternalId, componentKeys) =>
        promoteGatewayPass({orgId, gatewayExternalId, componentKeys}),
    resolveExternalId: bluetoothPromotion.resolveBluetoothChildExternalId,
    remove: async (orgId, externalId) => {
        // A tombstone keeps the device row and its bindings; only membership moves.
        const removed = await bluetoothPromotion.removeBluetoothChild(orgId, {
            externalId,
            retention: 'tombstone'
        });
        EventDistributor.invalidateOrganizationInventory({
            orgId,
            externalIds: [externalId]
        });
        return removed;
    },
    emitCreated: (externalId, orgId, gatewayExternalId) =>
        EventDistributor.emitDeviceCreated({
            externalId,
            source: BT_SOURCE,
            orgId,
            gatewayExternalId
        }),
    emitUpdated: (
        externalId,
        orgId,
        gatewayExternalId,
        staleRouteGatewayExternalIds
    ) =>
        EventDistributor.emitDeviceUpdated({
            externalId,
            source: BT_SOURCE,
            orgId,
            gatewayExternalId,
            staleRouteGatewayExternalIds
        }),
    emitDeleted: (
        externalId,
        orgId,
        gatewayExternalId,
        staleRouteGatewayExternalIds
    ) =>
        EventDistributor.emitDeviceDeleted({
            externalId,
            source: BT_SOURCE,
            orgId,
            gatewayExternalId,
            staleRouteGatewayExternalIds
        })
};

// Remove the promoted device for a child that was unbound from its gateway.
// No-op if the child was never promoted.
export async function demoteRemovedChild(
    gatewayExternalId: string,
    componentKey: string,
    deps: AutoPromoteDeps = defaultDeps
): Promise<void> {
    const orgId = deps.getDeviceOrg(gatewayExternalId);
    if (!orgId) return;
    const externalId = await deps.resolveExternalId(
        orgId,
        gatewayExternalId,
        componentKey
    );
    if (!externalId) return;
    const removed = await deps.remove(orgId, externalId);
    deps.emitDeleted(
        externalId,
        orgId,
        gatewayExternalId,
        removed?.staleRouteGatewayExternalIds
    );
    bluetoothPromotion.traceBluDemoted(
        externalId,
        `${componentKey}@${gatewayExternalId}`
    );
}

// Is this device's org mapped yet? Promotion no-ops without it, so the device
// layer uses this to avoid recording an un-done reconcile as done.
export function isDeviceOrgKnown(shellyID: string): boolean {
    return EventDistributor.getDeviceOrg(shellyID) != null;
}

/** What BluetoothAutoPromoter offers its takers. */
export interface BluetoothAutoPromoterContract
    extends Pick<
        BluetoothAutoPromoter,
        'reconcileGatewayChildren' | 'demoteAllChildren'
    > {}

@Injectable()
export class BluetoothAutoPromoter implements BluetoothAutoPromoterContract {
    private readonly logger = getLogger('BluetoothAutoPromoter');

    // Wire the promotion runtime into the device layer's port. The module
    // builds this class at startup, so the runtime is registered before any
    // device persists and triggers a reconcile.
    public constructor(
        private readonly bluChildRuntime: BluChildRuntimeHolder,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.bluChildRuntime.registerBluChildRuntime({
            actions: this.backgroundActions(),
            isOrgKnown: isDeviceOrgKnown,
            demoteAllChildren: (gatewayExternalId) =>
                this.demoteAllChildren(gatewayExternalId)
        });
    }

    // Promote every bound child of a gateway that is not already a device.
    // Idempotent: a re-run promotes nothing new. No-op if the org is not mapped
    // yet (a later persist retries once the device-org map catches up). Reads the
    // gateway's children from the DB, so the caller must persist config first.
    public async reconcileGatewayChildren(
        gatewayExternalId: string,
        deps: AutoPromoteDeps = defaultDeps
    ): Promise<void> {
        const orgId = deps.getDeviceOrg(gatewayExternalId);
        if (!orgId) return;
        const {items} = await deps.listCandidates(orgId, gatewayExternalId);
        const outcomes = deps.promoteBatch
            ? await deps.promoteBatch(
                  orgId,
                  gatewayExternalId,
                  items.map((child) => child.componentKey)
              )
            : await Promise.all(
                  items.map(async (child) => ({
                      componentKey: child.componentKey,
                      ...(await deps.promote(
                          orgId,
                          gatewayExternalId,
                          child.componentKey,
                          false
                      ))
                  }))
              );
        EventDistributor.batchBluetoothInventoryChanges(() => {
            for (const outcome of outcomes) {
                this.announcePromotionOutcome(
                    outcome,
                    {orgId, gatewayExternalId},
                    deps
                );
            }
        });
    }

    private announcePromotionOutcome(
        outcome: PromotionOutcome & {componentKey: string},
        gateway: {orgId: string; gatewayExternalId: string},
        deps: AutoPromoteDeps
    ): void {
        const {orgId, gatewayExternalId} = gateway;
        try {
            const {externalId, created, changed, componentKey} = outcome;
            const via = `${componentKey}@${gatewayExternalId}`;
            if (created) {
                deps.emitCreated(externalId, orgId, gatewayExternalId);
                bluetoothPromotion.traceBluPromoted(externalId, via);
            } else if (changed) {
                deps.emitUpdated(
                    externalId,
                    orgId,
                    gatewayExternalId,
                    outcome.staleRouteGatewayExternalIds
                );
                bluetoothPromotion.traceIngressStage(
                    externalId,
                    'blu-refreshed',
                    via
                );
            } else {
                this.observabilityRecorder.incrementCounter(
                    'blu_promotion_noop_total'
                );
            }
        } catch (err) {
            bluetoothPromotion.traceIngressDropped(
                outcome.componentKey,
                'blu_promote_failed'
            );
            this.logger.warn(
                'auto-promote failed gateway=%s child=%s',
                gatewayExternalId,
                outcome.componentKey,
                {err}
            );
        }
    }

    // Demote every promoted child of a gateway. Called before a gateway device is
    // deleted, so its BLU children don't linger as orphaned "online" ghosts.
    public async demoteAllChildren(
        gatewayExternalId: string,
        deps: AutoPromoteDeps = defaultDeps
    ): Promise<void> {
        const orgId = deps.getDeviceOrg(gatewayExternalId);
        if (!orgId) return;
        const {items} = await deps.listCandidates(orgId, gatewayExternalId);
        for (const child of items) {
            if (!child.alreadyPromoted) continue;
            try {
                await demoteRemovedChild(
                    gatewayExternalId,
                    child.componentKey,
                    deps
                );
            } catch (err) {
                this.logger.warn(
                    'auto-demote-all failed gateway=%s child=%s',
                    gatewayExternalId,
                    child.componentKey,
                    {err}
                );
            }
        }
    }

    // Production actions: promote/demote run in the background so persistence is
    // never blocked; failures are logged, not thrown.
    private backgroundActions(): ChildReconcileActions {
        return {
            reconcile: (gatewayExternalId) =>
                bluetoothPromotion.runBluetoothReconcile(() =>
                    this.reconcileGatewayChildrenSafe(gatewayExternalId)
                ),
            demote: (gatewayExternalId, componentKey) =>
                void demoteRemovedChild(gatewayExternalId, componentKey).catch(
                    (err) =>
                        this.logger.warn(
                            'BLU auto-demote failed for %s %s',
                            gatewayExternalId,
                            componentKey,
                            {err}
                        )
                )
        };
    }

    private async reconcileGatewayChildrenSafe(
        gatewayExternalId: string
    ): Promise<boolean> {
        const startedAt = Date.now();
        try {
            await this.reconcileGatewayChildren(gatewayExternalId);
            recordBluReconcileRun('succeeded', Date.now() - startedAt);
            return true;
        } catch (err) {
            recordBluReconcileRun('failed', Date.now() - startedAt);
            // Keep the prior state so the next persist retries instead of losing
            // the child when a gateway-level read fails.
            this.logger.warn(
                'BLU auto-promote failed for %s',
                gatewayExternalId,
                {
                    err
                }
            );
            return false;
        }
    }
}
