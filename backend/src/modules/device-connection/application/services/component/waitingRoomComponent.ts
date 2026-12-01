import {
    WAITINGROOM_DESCRIBE,
    WAITINGROOM_GET_COUNTS_PARAMS_SCHEMA,
    WAITINGROOM_GET_DENIED_PARAMS_SCHEMA,
    WAITINGROOM_GET_PENDING_PARAMS_SCHEMA,
    WAITINGROOM_LIST_DENIED_PARAMS_SCHEMA,
    WAITINGROOM_LIST_PARAMS_SCHEMA,
    type WaitingRoomAcceptResponse,
    type WaitingRoomApproveParams,
    type WaitingRoomBulkAcceptStatus,
    type WaitingRoomListParams,
    type WaitingRoomRejectParams
} from '@contracts/waitingroom';
import {
    WaitingroomAcceptAllStartParamsSchemaDto,
    WaitingroomAcceptBulkStartParamsSchemaDto,
    WaitingroomAcceptByExternalIdParamsSchemaDto,
    WaitingroomAcceptByIdParamsSchemaDto,
    WaitingroomApproveParamsSchemaDto,
    WaitingroomEntryParamsSchemaDto,
    WaitingroomJobRefParamsSchemaDto,
    WaitingroomQuarantineParamsSchemaDto,
    WaitingroomRejectParamsSchemaDto,
    WaitingroomRejectPendingParamsSchemaDto
} from '@contracts/waitingroom.params.dto';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {Injectable} from '@nestjs/common';
import {
    ACCESS_CONTROL,
    admitBatchByIds,
    groupAddDevicesBatch
} from '@platform/database/PostgresProvider';
import {analyzeAfterBulkLoad} from '@platform/database/services/databaseDbStatistics.service';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import Component from '@platform/rpc/component/Component';
import {requireOrganizationId} from '@platform/rpc/scope';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    canAcceptPending,
    canQuarantinePending,
    canReadWaitingRoom,
    canRejectPending
} from '../../../../identity-access/application/services/component/waitingRoomPermissions';
import {
    approveWaitingRoom,
    countOpenWaitingRoom,
    createIdentity,
    ensureApprovedFleetDevice,
    getWaitingRoom,
    recordRejection,
    rejectWaitingRoom,
    resolveRejection
} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {WAITING_ROOM_RPC} from '../../../api/dto/deviceConnectionRpc.dto';
import {parseWaitingRoomEntryId} from '../../utils/deviceConnectionUnified.util';
import {WaitingRoomProbeRegistry} from '../../utils/deviceIngress/waitingRoomProbeRegistry';
import {logDeviceIngressAudit} from '../deviceIngress/audit';
import {setWaitingRoomOpenCount} from '../deviceIngress/metrics';
import {recordWaitingRoomRejection} from '../deviceIngress/rejections';
import {
    approveWaitingRoomEntry,
    probeWaitingRoomEntry,
    rejectWaitingRoomEntry,
    requireWaitingRoomEntry
} from '../deviceIngress/waitingRoom';
import {WaitingRoom} from '../WaitingRoom';
import {AcceptExternalIds} from '../WaitingRoom/acceptExternalIds';
import {
    BulkAcceptJob,
    cancelBulkAccept,
    getBulkAccept
} from '../WaitingRoom/bulkAcceptJob';
import {dropPending, markRejected} from '../WaitingRoom/redisWaitingStore';
import {Unified} from '../WaitingRoom/unified';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

interface Config {
    enable: boolean;
}

/** What WaitingRoomComponentService offers the waiting room component. */
interface WaitingRoomComponentServiceContract
    extends Pick<WaitingRoomComponentService, 'buildAcceptResponse'> {}

const waitingRoomRepository = {
    approveWaitingRoom,
    createIdentity,
    ensureApprovedFleetDevice,
    getWaitingRoom,
    recordRejection,
    resolveRejection,
    rejectWaitingRoom
};

@Injectable()
export class WaitingRoomComponentService
    implements WaitingRoomComponentServiceContract
{
    public constructor(private readonly waitingRoom: WaitingRoom) {}

    public buildAcceptResponse(input: {
        success: Array<number | string>;
        error: Array<number | string>;
        acceptedIds: number[];
        acceptedExternalIds: string[];
    }): WaitingRoomAcceptResponse {
        return {
            ...input,
            pendingCount: this.waitingRoom.countPendingDevices()
        };
    }
}

@Injectable()
export class WaitingRoomComponent extends Component<Config> {
    constructor(
        private readonly waitingRoom: WaitingRoom,
        private readonly service: WaitingRoomComponentService,
        private readonly unified: Unified,
        private readonly acceptIds: AcceptExternalIds,
        private readonly bulkAccept: BulkAcceptJob,
        private readonly probes: WaitingRoomProbeRegistry,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly devicesHelpers: DevicesReadsFacade,
        private readonly recorder: ObservabilityRecorder
    ) {
        super('waitingroom', {viewer_visible: true});
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.Describe)
    @Component.NoPermissions
    describe(): DescribeOutput {
        return WAITINGROOM_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.GetPending)
    @Component.CheckPermissions(canReadWaitingRoom)
    async getPending(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            WAITINGROOM_GET_PENDING_PARAMS_SCHEMA
        );
        // Unpaged — the operator sees every pending device, not 100.
        const items = await this.unified.listAllOpenWaitingRoom(
            requireOrganizationId(sender)
        );
        return Object.fromEntries(items.map((item) => [item.entryId, item]));
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.GetDenied)
    @Component.CheckPermissions(canReadWaitingRoom)
    async getDenied(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            WAITINGROOM_GET_DENIED_PARAMS_SCHEMA
        );
        return await this.waitingRoom.getDenied(requireOrganizationId(sender));
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.GetCounts)
    @Component.CheckPermissions(canReadWaitingRoom)
    async getCounts(params: unknown, sender: Caller) {
        const p = validateOrThrow<WaitingRoomListParams>(
            params ?? {},
            WAITINGROOM_GET_COUNTS_PARAMS_SCHEMA
        );
        const list = await this.unified.listUnifiedWaitingRoom({
            organizationId: requireOrganizationId(sender),
            ...p,
            state: p.state ?? 'open'
        });
        return {pendingCount: list.total};
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.List)
    @Component.CheckPermissions(canReadWaitingRoom)
    async list(params: unknown, sender: Caller) {
        const p = validateOrThrow<WaitingRoomListParams>(
            params ?? {},
            WAITINGROOM_LIST_PARAMS_SCHEMA
        );
        const list = await this.unified.listUnifiedWaitingRoom({
            organizationId: requireOrganizationId(sender),
            ...p,
            state: p.state ?? 'open'
        });
        return buildListResponse(
            list.items,
            list.total,
            list.limit,
            list.offset
        );
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.Get, {
        params: WaitingroomEntryParamsSchemaDto
    })
    @Component.CheckPermissions(canReadWaitingRoom)
    async get(p: WaitingroomEntryParamsSchemaDto, sender: Caller) {
        const item = await this.unified.getUnifiedWaitingRoomEntry({
            organizationId: requireOrganizationId(sender),
            entryId: p.entryId
        });
        if (!item) throw DomainError.notFound('waitingRoom.entry', p.entryId);
        return item;
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.Probe, {
        params: WaitingroomEntryParamsSchemaDto
    })
    @Component.CheckPermissions(canReadWaitingRoom)
    @Component.RateLimit('expensive')
    async probe(p: WaitingroomEntryParamsSchemaDto, sender: Caller) {
        const parsed = parseWaitingRoomEntryId(p.entryId);
        if (parsed.source === 'legacy') {
            const item = await this.unified.getUnifiedWaitingRoomEntry({
                organizationId: requireOrganizationId(sender),
                entryId: p.entryId
            });
            if (!item)
                throw DomainError.notFound('waitingRoom.entry', p.entryId);
            return {source: 'legacy', live: false, status: item.status};
        }
        return probeWaitingRoomEntry({
            organizationId: requireOrganizationId(sender),
            waitingRoomId: parsed.id,
            repository: waitingRoomRepository,
            getProbe: (organizationId, reportedExternalId) =>
                this.probes.getWaitingRoomProbe(
                    organizationId,
                    reportedExternalId
                )
        });
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.ListDenied)
    @Component.CheckPermissions(canReadWaitingRoom)
    async listDenied(params: unknown, sender: Caller) {
        const p = validateOrThrow<WaitingRoomListParams>(
            params ?? {},
            WAITINGROOM_LIST_DENIED_PARAMS_SCHEMA
        );
        const list = await this.unified.listUnifiedWaitingRoom({
            organizationId: requireOrganizationId(sender),
            ...p,
            state: 'rejected'
        });
        return buildListResponse(
            list.items,
            list.total,
            list.limit,
            list.offset
        );
    }

    @Component.Expose(WAITING_ROOM_RPC.method.AcceptPendingById, {
        params: WaitingroomAcceptByIdParamsSchemaDto
    })
    @Component.CheckPermissions(canAcceptPending)
    async acceptPendingById(
        rawParams: WaitingroomAcceptByIdParamsSchemaDto,
        sender: Caller
    ) {
        const {ids, groupId} = rawParams;
        const username = sender.getUser()?.username;
        const orgId = requireOrganizationId(sender);

        // Atomic UPDATE...RETURNING: missing ids drop out, so no allow-then-fetch race
        const records = await admitBatchByIds(
            ids,
            ACCESS_CONTROL.ALLOWED,
            orgId
        );
        const foundIds = new Set(records.map((r) => r.id));
        const externalIds = records.map((r) => r.external_id).filter(Boolean);
        const success = ids.filter((id) => foundIds.has(id));
        const error = ids.filter((id) => !foundIds.has(id));

        // Bind the stored owner before the approve below lets devices announce themselves
        this.devicesEvents.bindDevicesToOrganization(externalIds, orgId);
        await analyzeAfterBulkLoad(records.length, 'waiting room accept');

        this.waitingRoom.approveDevicesBatch(records, username);
        await this.#dropStoreEntries(orgId, externalIds);
        this.devicesHelpers.emitWaitingRoomAcceptedBatch(success, orgId);

        if (typeof groupId === 'number' && externalIds.length > 0) {
            try {
                await groupAddDevicesBatch(orgId, groupId, externalIds);
                this.devicesEvents.invalidateGroupMembership(
                    orgId,
                    externalIds
                );
            } catch (err) {
                this.logger.warn(
                    'Failed to batch-add %d devices to group %d',
                    externalIds.length,
                    groupId,
                    {err}
                );
            }
        }

        return this.service.buildAcceptResponse({
            success,
            error,
            acceptedIds: success,
            acceptedExternalIds: externalIds
        });
    }

    @Component.Expose(WAITING_ROOM_RPC.method.AcceptPendingByExternalId, {
        params: WaitingroomAcceptByExternalIdParamsSchemaDto
    })
    @Component.CheckPermissions(canAcceptPending)
    async acceptPendingByExternal(
        params: WaitingroomAcceptByExternalIdParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender);
        const {success, error, records} =
            await this.acceptIds.acceptExternalIds({
                organizationId: orgId,
                externalIds: params.externalIds,
                groupId: params.groupId,
                username: sender.getUser()?.username
            });

        return this.service.buildAcceptResponse({
            success,
            error,
            acceptedIds: records.map((r) => r.id),
            acceptedExternalIds: success
        });
    }

    @Component.Expose(WAITING_ROOM_RPC.method.AcceptBulkStart, {
        params: WaitingroomAcceptBulkStartParamsSchemaDto
    })
    @Component.CheckPermissions(canAcceptPending)
    @Component.RateLimit('expensive')
    async acceptBulkStart(
        p: WaitingroomAcceptBulkStartParamsSchemaDto,
        sender: Caller
    ) {
        const {jobId, total} = await this.bulkAccept.startBulkAccept({
            organizationId: requireOrganizationId(sender),
            externalIds: p.externalIds,
            groupId: p.groupId,
            username: sender.getUser()?.username
        });
        return {jobId, total};
    }

    @Component.Expose(WAITING_ROOM_RPC.method.AcceptAllStart, {
        params: WaitingroomAcceptAllStartParamsSchemaDto
    })
    @Component.CheckPermissions(canAcceptPending)
    @Component.RateLimit('expensive')
    async acceptAllStart(
        p: WaitingroomAcceptAllStartParamsSchemaDto,
        sender: Caller
    ) {
        const organizationId = requireOrganizationId(sender);
        // Unpaged: accept-all covers every pending device, not a loaded page.
        const externalIds =
            await this.unified.listAllOpenExternalIds(organizationId);
        const {jobId, total} = await this.bulkAccept.startBulkAccept({
            organizationId,
            externalIds,
            groupId: p.groupId,
            username: sender.getUser()?.username
        });
        return {jobId, total};
    }

    @Component.NoAudit
    @Component.Expose(WAITING_ROOM_RPC.method.AcceptBulkStatus, {
        params: WaitingroomJobRefParamsSchemaDto
    })
    @Component.CheckPermissions(canReadWaitingRoom)
    async acceptBulkStatus(
        p: WaitingroomJobRefParamsSchemaDto,
        sender: Caller
    ): Promise<WaitingRoomBulkAcceptStatus> {
        const record = await getBulkAccept(
            requireOrganizationId(sender),
            p.jobId
        );
        if (!record) {
            throw DomainError.notFound('waitingRoom.bulkAcceptJob', p.jobId);
        }
        const {organizationId: _drop, ...status} = record;
        return status;
    }

    @Component.Expose(WAITING_ROOM_RPC.method.AcceptBulkCancel, {
        params: WaitingroomJobRefParamsSchemaDto
    })
    @Component.CheckPermissions(canAcceptPending)
    async acceptBulkCancel(
        p: WaitingroomJobRefParamsSchemaDto,
        sender: Caller
    ) {
        return cancelBulkAccept(requireOrganizationId(sender), p.jobId);
    }

    @Component.Expose(WAITING_ROOM_RPC.method.Approve, {
        params: WaitingroomApproveParamsSchemaDto
    })
    @Component.CheckPermissions(canAcceptPending)
    @Component.RateLimit('expensive')
    async approve(p: WaitingroomApproveParamsSchemaDto, sender: Caller) {
        const parsed = parseWaitingRoomEntryId(p.entryId);
        if (parsed.source === 'legacy') {
            return this.acceptPendingByExternal(
                {externalIds: [parsed.id], groupId: p.groupId},
                sender
            );
        }
        return this.approveIngressEntry(parsed.id, p, sender);
    }

    @Component.Expose(WAITING_ROOM_RPC.method.RejectPending, {
        params: WaitingroomRejectPendingParamsSchemaDto
    })
    @Component.CheckPermissions(canRejectPending)
    async rejectPending(
        rawParams: WaitingroomRejectPendingParamsSchemaDto,
        sender: Caller
    ) {
        const {shellyIDs} = rawParams;
        const username = sender.getUser()?.username;
        const orgId = requireOrganizationId(sender);

        // Numeric = DB id (denied-list); string = external shellyID.
        const numericIds: number[] = [];
        const externalIds: string[] = [];
        for (const id of shellyIDs) {
            const numericId = Number(id);
            if (Number.isInteger(numericId) && numericId > 0) {
                numericIds.push(numericId);
            } else {
                externalIds.push(id);
            }
        }

        const success: string[] = [];
        const error: string[] = [];

        if (numericIds.length > 0) {
            try {
                const records = await admitBatchByIds(
                    numericIds,
                    ACCESS_CONTROL.DENIED,
                    orgId
                );
                const foundIds = new Set(records.map((r) => r.id));
                const externalIds = records
                    .map((r) => r.external_id)
                    .filter((id): id is string => Boolean(id));
                success.push(
                    ...numericIds
                        .filter((id) => foundIds.has(id))
                        .map((id) => String(id))
                );
                error.push(
                    ...numericIds
                        .filter((id) => !foundIds.has(id))
                        .map((id) => String(id))
                );
                for (const record of records) {
                    this.devicesHelpers.emitWaitingRoomDenied(record.id, orgId);
                }
                await Promise.all(
                    externalIds.map((externalId) =>
                        markRejected(orgId, externalId)
                    )
                );
                await this.#dropStoreEntries(orgId, externalIds);
            } catch (err) {
                this.logger.warn('Failed to deny by id batch', {err});
                error.push(...numericIds.map((id) => String(id)));
            }
        }

        if (externalIds.length > 0) {
            const result = await this.waitingRoom.denyDevicesByExternalIds(
                externalIds,
                username,
                orgId
            );
            success.push(...result.success);
            error.push(...result.error);
            for (const id of result.deniedIds)
                this.devicesHelpers.emitWaitingRoomDenied(id, orgId);
        }

        return {success, error};
    }

    @Component.Expose(WAITING_ROOM_RPC.method.Reject, {
        params: WaitingroomRejectParamsSchemaDto
    })
    @Component.CheckPermissions(canRejectPending)
    async reject(p: WaitingroomRejectParamsSchemaDto, sender: Caller) {
        const parsed = parseWaitingRoomEntryId(p.entryId);
        if (parsed.source === 'legacy') {
            return this.rejectPending({shellyIDs: [parsed.id]}, sender);
        }
        return this.rejectIngressEntry(parsed.id, p, sender);
    }

    // Destructive: rewrites device WS config and reboots; adversarial devices only
    @Component.Expose(WAITING_ROOM_RPC.method.Quarantine, {
        params: WaitingroomQuarantineParamsSchemaDto
    })
    @Component.CheckPermissions(canQuarantinePending)
    async quarantine(
        rawParams: WaitingroomQuarantineParamsSchemaDto,
        sender: Caller
    ) {
        const {shellyIDs} = rawParams;
        const externalIds = shellyIDs.map(String);
        const orgId = requireOrganizationId(sender);
        const result = await this.waitingRoom.quarantineDevicesByExternalIds(
            externalIds,
            sender.getUser()?.username,
            orgId
        );
        for (const id of result.deniedIds)
            this.devicesHelpers.emitWaitingRoomDenied(id, orgId);
        return {success: result.success, error: result.error};
    }

    protected override getDefaultConfig(): Config {
        return {
            enable: true
        };
    }

    // Drop open store entries after a DB approve.
    async #dropStoreEntries(
        organizationId: string,
        externalIds: string[]
    ): Promise<void> {
        await Promise.all(
            externalIds.map(async (externalId) => {
                try {
                    await dropPending(organizationId, externalId);
                } catch (err) {
                    this.logger.warn('Store drop failed for %s', externalId, {
                        err
                    });
                }
            })
        );
    }

    private async approveIngressEntry(
        waitingRoomId: string,
        params: WaitingRoomApproveParams,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender);
        const entry = await requireWaitingRoomEntry({
            organizationId: orgId,
            waitingRoomId,
            repository: waitingRoomRepository
        });
        const profileId = params.profileId ?? entry.profileId;
        if (!profileId)
            throw DomainError.invalidParams('profileId is required');
        const result = await approveWaitingRoomEntry({
            organizationId: orgId,
            entry,
            params: {
                waitingRoomId,
                action: params.action ?? 'create_new_device',
                deviceId: params.deviceId,
                profileId
            },
            repository: waitingRoomRepository
        });
        publishFleetDeviceBinding(
            orgId,
            entry.reportedExternalId,
            this.devicesEvents
        );
        await publishWaitingRoomGauge(orgId, this.recorder);
        await auditIngressWaitingRoom(
            sender,
            'waiting_room_approved',
            entry.id,
            {
                identityId: result.identity.id,
                action: params.action ?? 'create_new_device'
            }
        );
        return result;
    }

    private async rejectIngressEntry(
        waitingRoomId: string,
        params: WaitingRoomRejectParams,
        sender: Caller
    ) {
        const reasonCode = params.reasonCode;
        if (!reasonCode)
            throw DomainError.invalidParams('reasonCode is required');
        const orgId = requireOrganizationId(sender);
        const entry = await rejectWaitingRoomEntry({
            organizationId: orgId,
            params: {waitingRoomId, reasonCode},
            repository: waitingRoomRepository
        });
        const rejection = await recordWaitingRoomRejection({
            organizationId: orgId,
            waitingRoomId,
            reasonCode,
            detail: params.detail,
            entry,
            repository: waitingRoomRepository
        });
        await applyIngressRejectCooldown(orgId, entry.reportedExternalId);
        await publishWaitingRoomGauge(orgId, this.recorder);
        await auditIngressWaitingRoom(
            sender,
            'waiting_room_rejected',
            entry.id,
            {
                rejectionId: rejection.id,
                reasonCode
            }
        );
        return {success: true, entry, rejection};
    }
}

async function applyIngressRejectCooldown(
    organizationId: string,
    reportedExternalId: string
): Promise<void> {
    await markRejected(organizationId, reportedExternalId);
    await dropPending(organizationId, reportedExternalId);
}

async function publishWaitingRoomGauge(
    organizationId: string,
    recorder: ObservabilityRecorder
): Promise<void> {
    setWaitingRoomOpenCount(
        await countOpenWaitingRoom({organizationId}),
        recorder
    );
}

function publishFleetDeviceBinding(
    organizationId: string,
    reportedExternalId: string,
    devicesEvents: DevicesEventsFacade
): void {
    devicesEvents.publishDeviceOrgBinding(reportedExternalId, organizationId);
}

async function auditIngressWaitingRoom(
    sender: Caller,
    kind: 'waiting_room_approved' | 'waiting_room_rejected',
    subjectId: string,
    details: Record<string, unknown>
): Promise<void> {
    await logDeviceIngressAudit({
        kind,
        organizationId: requireOrganizationId(sender),
        actor:
            sender.getUser()?.username ?? sender.getUser()?.userId ?? 'unknown',
        subjectId,
        details
    });
}
