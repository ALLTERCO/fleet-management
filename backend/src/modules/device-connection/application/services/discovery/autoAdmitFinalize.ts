import {logAutoAdmitViaDiscovery} from '@modules/audit/public/audit.bridge';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {Injectable} from '@nestjs/common';
import {
    ACCESS_CONTROL,
    admitBatch,
    type get_resp_t,
    groupAddDevicesBatch
} from '@platform/database/PostgresProvider';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {DeviceTrustCache} from '../deviceIngress/deviceTrustCache';

import type {AutoAdmitBindResult} from '../../types/discovery/deviceConnectionAutoAdmitFinalize.types';
import type {AdmissionIntent} from '../../types/WaitingRoom/types';

interface AutoAdmitFinalizeDeps {
    admitBatch: typeof admitBatch;
    groupAddDevicesBatch: (
        organizationId: string,
        groupId: number,
        shellyIds: string[]
    ) => Promise<number>;
    setDeviceOrg: (shellyId: string, organizationId: string) => void;
    invalidateOrganizationAccess: (orgId: string) => void;
    invalidateGroupMembership: (
        orgId: string,
        externalIds?: readonly string[]
    ) => void;
    logAutoAdmitViaDiscovery: typeof logAutoAdmitViaDiscovery;
}

/** The auto-admit finalize hooks the waiting room runs: the bind before approve and the audit after the intent is consumed. */
interface AutoAdmitFinalizeContract {
    readonly bindAutoAdmittedDeviceOrg: (
        shellyID: string,
        intent: AdmissionIntent
    ) => Promise<AutoAdmitBindResult>;
    readonly recordAutoAdmitAudit: (
        shellyID: string,
        intent: AdmissionIntent
    ) => void;
}

/** Binds an auto-admitted device to its org (and group) and records the audit; the two hooks are arrow properties so the waiting room can hold them without losing this. */
@Injectable()
export class AutoAdmitFinalize implements AutoAdmitFinalizeContract {
    private static readonly buildDefaultDeps = (
        devicesEvents: DevicesEventsFacade
    ): AutoAdmitFinalizeDeps => ({
        admitBatch,
        groupAddDevicesBatch,
        setDeviceOrg: (...args) => devicesEvents.setDeviceOrg(...args),
        invalidateOrganizationAccess: (...args) =>
            devicesEvents.invalidateOrganizationAccess(...args),
        invalidateGroupMembership: (...args) =>
            devicesEvents.invalidateGroupMembership(...args),
        logAutoAdmitViaDiscovery: logAutoAdmitViaDiscovery
    });

    private readonly logger = getLogger('auto-admit-finalize');

    private readonly defaultDeps: AutoAdmitFinalizeDeps;

    private activeDeps: AutoAdmitFinalizeDeps;

    public constructor(
        private readonly trustCache: DeviceTrustCache,
        devicesEvents: DevicesEventsFacade,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {
        this.defaultDeps = AutoAdmitFinalize.buildDefaultDeps(devicesEvents);
        this.activeDeps = this.defaultDeps;
    }

    public setAutoAdmitFinalizeDepsForTests(
        overrides: Partial<AutoAdmitFinalizeDeps> | null
    ): void {
        this.activeDeps = overrides
            ? {...this.defaultDeps, ...overrides}
            : this.defaultDeps;
    }

    // Create-or-claim and mark ALLOWED in one guarded write so Shelly.Connect finds it bound
    public readonly bindAutoAdmittedDeviceOrg = async (
        shellyID: string,
        intent: AdmissionIntent
    ): Promise<AutoAdmitBindResult> => {
        const bound = await this.bindDeviceOrg(
            shellyID,
            intent.organization_id
        );
        if (bound !== 'bound') return bound;
        // The intake read cached PENDING moments ago; the next reconnect must see ALLOWED.
        await this.trustCache.invalidateAccessControl(shellyID);
        const groupMembershipChanged = await this.addToGroupSafe(
            shellyID,
            intent
        );
        if (groupMembershipChanged) {
            this.activeDeps.invalidateGroupMembership(intent.organization_id, [
                shellyID
            ]);
        } else {
            this.activeDeps.invalidateOrganizationAccess(
                intent.organization_id
            );
        }
        return 'bound';
    };

    public readonly recordAutoAdmitAudit = (
        shellyID: string,
        intent: AdmissionIntent
    ): void => {
        this.activeDeps.logAutoAdmitViaDiscovery({
            shellyId: shellyID,
            organizationId: intent.organization_id,
            groupId: intent.group_id,
            createdBy: null
        });
    };

    private async bindDeviceOrg(
        shellyID: string,
        organizationId: string
    ): Promise<AutoAdmitBindResult> {
        const rows = await this.runAdmitBatch(shellyID, organizationId);
        if (rows === null) return 'failed';
        const row = rows.find((r) => r.external_id === shellyID);
        if (!row) {
            this.logger.error(
                'auto-admit matched no row for %s org=%s — retired or owned by another org',
                shellyID,
                organizationId
            );
            return 'failed';
        }
        if (row.control_access === ACCESS_CONTROL.DENIED) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.waitingRoomAutoAdmitRefused
            );
            this.logger.warn(
                'auto-admit refused for %s org=%s — device is DENIED',
                shellyID,
                organizationId
            );
            return 'refused';
        }
        if (row.control_access !== ACCESS_CONTROL.ALLOWED) {
            this.logger.error(
                'auto-admit left %s org=%s at control_access=%d',
                shellyID,
                organizationId,
                row.control_access
            );
            return 'failed';
        }
        this.activeDeps.setDeviceOrg(shellyID, organizationId);
        return 'bound';
    }

    // Unattended paths never override DENIED; a first-seen device still gets a row
    private async runAdmitBatch(
        shellyID: string,
        organizationId: string
    ): Promise<get_resp_t[] | null> {
        try {
            return await this.activeDeps.admitBatch(
                [{externalId: shellyID}],
                ACCESS_CONTROL.ALLOWED,
                organizationId,
                false,
                true
            );
        } catch (err) {
            this.logger.error('admitBatch threw for auto-admit %s', shellyID, {
                err
            });
            return null;
        }
    }

    private async addToGroupSafe(
        shellyID: string,
        intent: AdmissionIntent
    ): Promise<boolean> {
        if (intent.group_id === null) return false;
        try {
            await this.activeDeps.groupAddDevicesBatch(
                intent.organization_id,
                intent.group_id,
                [shellyID]
            );
            return true;
        } catch (err) {
            // Bind already committed, so the device is admitted but not grouped; fail loud, not warn
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.waitingRoomGroupAddFailed
            );
            this.logger.error(
                'auto-admit %s bound to org but group-add to group %d FAILED — device admitted yet absent from the group',
                shellyID,
                intent.group_id,
                {err}
            );
            return false;
        }
    }
}
