// Composite reads: device, waiting-room and alert state in one round trip for mobile launch and resume.

import {
    MOBILE_GET_BOOTSTRAP_PARAMS_SCHEMA,
    type MobileBootstrapResponse,
    type MobileGetBootstrapParams,
    type MobileSyncDeltaResponse
} from '@contracts/mobile';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {MobileHelpers} from './mobileHelpers';

import type {MobileSyncDeltaParamsSchemaDto} from '@contracts/mobile.params.dto';
import type {Caller} from '@platform/rpc/Caller';

/** What a mobile app reads on launch and on resume. */
@Injectable()
export class IntegrationsMobileSyncService {
    public constructor(private readonly helpers: MobileHelpers) {}

    public async getBootstrap(
        params: unknown,
        sender: Caller
    ): Promise<MobileBootstrapResponse> {
        const p = validateOrThrow<MobileGetBootstrapParams>(
            params ?? {},
            MOBILE_GET_BOOTSTRAP_PARAMS_SCHEMA
        );
        const username = sender.getUser()?.username;
        if (!username) throw RpcError.Unauthorized();

        const limit = p.deviceLimit ?? tuning.mobile.bootstrapDeviceLimit;
        const [permissions, deviceRes, wrState, alertCounts] =
            await Promise.all([
                this.helpers.readUserPermissions(sender),
                this.helpers.readSlimDevices(sender, limit),
                this.helpers.readWaitingRoomState(sender),
                this.helpers.readAlertCounts(sender)
            ]);

        return {
            serverTime: new Date().toISOString(),
            user: {
                username,
                organizationId: sender.getOrganizationId() ?? null,
                isAdmin: identityAccess.reportsTenantAdmin(sender)
            },
            permissions,
            uiCapabilities: identityAccess.resolveUiCapabilities(sender),
            devices: {
                visible: this.helpers.canSeeDevices(sender),
                items: deviceRes.items,
                total: deviceRes.total
            },
            waitingRoom: {
                visible: this.helpers.canSeeWaitingRoom(sender),
                pendingCount: wrState.count,
                pending: wrState.pending
            },
            alerts: {
                visible: this.helpers.canSeeAlerts(sender),
                openCount: alertCounts.open,
                criticalCount: alertCounts.critical
            }
        };
    }

    public async syncDelta(
        p: MobileSyncDeltaParamsSchemaDto,
        sender: Caller
    ): Promise<MobileSyncDeltaResponse> {
        const username = sender.getUser()?.username;
        if (!username) throw RpcError.Unauthorized();

        const sinceMs = Date.parse(p.since);
        if (!Number.isFinite(sinceMs)) {
            throw DomainError.invalidParams(
                'since must be a valid ISO timestamp'
            );
        }

        const [deviceRes, wrState, alertCounts] = await Promise.all([
            this.helpers.readSlimDevices(sender, tuning.mobile.syncDeltaLimit, {
                updatedSince: new Date(sinceMs).toISOString()
            }),
            this.helpers.readWaitingRoomState(sender),
            this.helpers.readAlertCounts(sender)
        ]);

        return {
            serverTime: new Date().toISOString(),
            devices: {
                visible: this.helpers.canSeeDevices(sender),
                changed: deviceRes.items
            },
            alerts: {
                visible: this.helpers.canSeeAlerts(sender),
                openCount: alertCounts.open,
                criticalCount: alertCounts.critical
            },
            waitingRoom: {
                visible: this.helpers.canSeeWaitingRoom(sender),
                pendingCount: wrState.count,
                pending: wrState.pending
            }
        };
    }
}
