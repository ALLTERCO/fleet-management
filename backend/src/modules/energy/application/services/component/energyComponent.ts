/** Energy namespace: explicit permission decorators because the name map returns null for it */

import {
    ENERGY_DELETE_BASELINE_EXCLUSION_PARAMS_SCHEMA,
    ENERGY_DELETE_LOGICAL_METER_PARAMS_SCHEMA,
    ENERGY_DELETE_METER_CONNECTION_PARAMS_SCHEMA,
    ENERGY_DESCRIBE,
    ENERGY_LIST_BASELINE_EXCLUSIONS_PARAMS_SCHEMA,
    ENERGY_LIST_METER_CONNECTIONS_PARAMS_SCHEMA,
    ENERGY_PREVIEW_COMMODITY_REPAIR_PARAMS_SCHEMA,
    ENERGY_REQUEUE_REJECTED_SYNC_BLOCK_PARAMS_SCHEMA,
    ENERGY_SAVE_BASELINE_EXCLUSION_PARAMS_SCHEMA,
    ENERGY_SAVE_LOGICAL_METER_PARAMS_SCHEMA,
    ENERGY_SAVE_METER_CONNECTION_PARAMS_SCHEMA,
    type EnergyApplyCommodityRepairResponse,
    type EnergyApplyLogicalMeterMeaningChangeResponse,
    type EnergyBaselineResponse,
    type EnergyCurrentResponse,
    type EnergyDeleteBaselineExclusionParams,
    type EnergyDeleteBaselineExclusionResponse,
    type EnergyDeleteLogicalMeterParams,
    type EnergyDeleteLogicalMeterResponse,
    type EnergyDeleteMeterConnectionParams,
    type EnergyDeleteMeterConnectionResponse,
    type EnergyGetResetAuditResponse,
    type EnergyListBaselineExclusionsParams,
    type EnergyListBaselineExclusionsResponse,
    type EnergyListLogicalMeterMeaningHistoryResponse,
    type EnergyListLogicalMeterMeaningReviewQueueResponse,
    type EnergyListLogicalMetersResponse,
    type EnergyListMeasurementPointsResponse,
    type EnergyListMeterConnectionsParams,
    type EnergyListMeterConnectionsResponse,
    type EnergyOvernightBaselineResponse,
    type EnergyPreviewCommodityRepairParams,
    type EnergyPreviewCommodityRepairResponse,
    type EnergyPreviewLogicalMeterMeaningChangeResponse,
    type EnergyProjectionResponse,
    type EnergyQueryResponse,
    type EnergyRejectedSyncBlocksResponse,
    type EnergyRequeueRejectedSyncBlockParams,
    type EnergyRequeueRejectedSyncBlockResponse,
    type EnergySaveBaselineExclusionParams,
    type EnergySaveBaselineExclusionResponse,
    type EnergySaveLogicalMeterParams,
    type EnergySaveLogicalMeterResponse,
    type EnergySaveMeterConnectionParams,
    type EnergySaveMeterConnectionResponse,
    type EnergySetPointOverrideResponse,
    type EnergySyncStatusResponse
} from '@contracts/energy';
import {
    EnergyApplyCommodityRepairParamsSchemaDto,
    EnergyApplyLogicalMeterMeaningChangeParamsSchemaDto,
    EnergyBaselineParamsSchemaDto,
    EnergyCurrentParamsSchemaDto,
    EnergyGetResetAuditParamsSchemaDto,
    EnergyListLogicalMeterMeaningHistoryParamsSchemaDto,
    EnergyOvernightBaselineParamsSchemaDto,
    EnergyProjectionParamsSchemaDto,
    EnergyQueryParamsSchemaDto,
    EnergySetPointOverrideParamsSchemaDto
} from '@contracts/energy.params.dto';
import {
    EnergyListLogicalMeterMeaningReviewQueueParamsSchemaDto,
    EnergyListLogicalMetersParamsSchemaDto,
    EnergyListMeasurementPointsParamsSchemaDto,
    EnergyPreviewLogicalMeterMeaningChangeParamsSchemaDto,
    EnergyRejectedSyncBlocksParamsSchemaDto,
    EnergySyncStatusParamsSchemaDto
} from '@contracts/energy.params2.dto';
import {AuditFacade} from '@modules/audit/public/facade/audit.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {organization} from '@modules/organization/public/facade/organization.facade';
import {Injectable} from '@nestjs/common';
import Component from '@platform/rpc/component/Component';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {
    deleteBaselineExclusion,
    listBaselineExclusions,
    saveBaselineExclusion
} from '../../../adapters/repositories/baselineExclusionRepository';
import {CommodityRepairRepository} from '../../../adapters/repositories/commodityRepairRepository';
import {
    countOpenRejectedBlocks,
    getOpenRejectedBlock,
    listRejectedBlocks,
    takeRejectedBlock
} from '../../../adapters/repositories/emSyncRejectedRepository';
import {upsertClassification} from '../../../adapters/repositories/energyClassificationRepository';
import {defaultEnergyRepository} from '../../../adapters/repositories/energyRepository';
import {defaultLogicalMeterMeaningRepository} from '../../../adapters/repositories/logicalMeterMeaningRepository';
import {
    deleteLogicalMeter,
    energySourceBelongsToOrg,
    groupBelongsToOrg,
    listLogicalMeters,
    locationBelongsToOrg,
    saveLogicalMeter
} from '../../../adapters/repositories/logicalMeterRepository';
import {
    deleteMeterConnection,
    listMeterConnections,
    saveMeterConnection
} from '../../../adapters/repositories/meterConnectionRepository';
import {
    handleDeleteBaselineExclusion,
    handleListBaselineExclusions,
    handleSaveBaselineExclusion
} from '../../utils/energyBaselineExclusionHandlers.util';
import {
    NOT_A_DEVICE_ID,
    namesExistingSetting
} from '../../utils/energyComponent.util';
import {
    handleDeleteLogicalMeter,
    handleListLogicalMeters
} from '../../utils/energyLogicalMeterHandlers.util';
import {
    handleApplyLogicalMeterMeaningChange,
    handleListLogicalMeterMeaningHistory,
    handleListLogicalMeterMeaningReviewQueue
} from '../../utils/energyLogicalMeterMeaningHandlers.util';
import {
    handleDeleteMeterConnection,
    handleListMeterConnections
} from '../../utils/energyMeterConnectionHandlers.util';
import {EmSyncStream} from '../device/emSyncStream';
import {
    handleEnergyBaseline,
    productionBaselineChangeFetcher,
    productionBaselineFetcher,
    productionBaselineLookup,
    productionBaselineTempFetcher
} from '../energy/baselineHandler';
import {
    handleApplyCommodityRepair,
    handlePreviewCommodityRepair
} from '../energy/commodityRepairHandler';
import {handleEnergyCurrent} from '../energy/currentHandler';
import {handleListMeasurementPoints} from '../energy/listMeasurementPointsHandler';
import {handleSaveLogicalMeter} from '../energy/logicalMeterHandlers';
import {handlePreviewLogicalMeterMeaningChange} from '../energy/logicalMeterMeaningHandlers';
import {handleSaveMeterConnection} from '../energy/meterConnectionHandlers';
import {handleEnergyMeterQuery} from '../energy/meterQueryHandler';
import {OvernightBaselineHandler} from '../energy/overnightBaselineHandler';
import {handleSetPointOverride} from '../energy/pointOverrideHandler';
import {ProjectionHandler} from '../energy/projectionHandler';
import {QueryHandler} from '../energy/queryHandler';
import {
    handleRejectedSyncBlocks,
    handleRequeueRejectedSyncBlock
} from '../energy/rejectedSyncBlocksHandler';
import {
    productionFetcher as defaultResetAuditFetcher,
    handleGetResetAudit
} from '../energy/resetAuditHandler';
import {handleEnergySyncStatus} from '../energy/syncStatusHandler';
import {EnergyOverrideCacheService} from '../energyOverrideCache';
import {EnergyOverrideLoader} from '../energyOverrideLoader';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';
import type {BaselineExclusionHandlerDeps} from '../../types/energyBaselineExclusionHandlers.types';
import type {LogicalMeterRepoSeam} from '../../types/energyLogicalMeterHandlers.types';
import type {LogicalMeterMeaningRepository} from '../../types/energyLogicalMeterMeaningRepository.types';
import type {MeterConnectionRepoSeam} from '../../types/energyMeterConnectionHandlers.types';
import type {PointOverrideRepoSeam} from '../../types/energyPointOverrideHandler.types';
import type {ResetAuditFetcher} from '../../types/energyResetAuditHandler.types';

@Injectable()
export class EnergyComponent extends Component {
    // Dead letter store for rejected meter blocks; PG calls only, bound statically.
    private static readonly rejectedSyncBlockStore = {
        list: listRejectedBlocks,
        countOpen: countOpenRejectedBlocks,
        get: getOpenRejectedBlock,
        take: takeRejectedBlock
    };

    // Stateless (PG calls only), so bound statically
    private static readonly productionLogicalMeterRepo: LogicalMeterRepoSeam = {
        save: saveLogicalMeter,
        remove: deleteLogicalMeter,
        list: listLogicalMeters
    };

    // Stateless (PG calls only), so bound statically
    private static readonly productionMeterConnectionRepo: MeterConnectionRepoSeam =
        {
            save: saveMeterConnection,
            remove: deleteMeterConnection,
            list: listMeterConnections
        };

    private static readonly productionEnergySourceExists =
        energySourceBelongsToOrg;

    // A meter's group/location tag must reference the caller's own scope tree.
    private static readonly productionGroupExists = groupBelongsToOrg;

    private static readonly productionLocationExists = locationBelongsToOrg;

    readonly #resetAuditFetcher: ResetAuditFetcher = defaultResetAuditFetcher;
    readonly #logicalMeterRepo: LogicalMeterRepoSeam =
        EnergyComponent.productionLogicalMeterRepo;
    readonly #meterConnectionRepo: MeterConnectionRepoSeam =
        EnergyComponent.productionMeterConnectionRepo;
    // Upserts the tier-1 classification override and re-seeds the device's cache rows
    readonly #pointOverrideRepo: PointOverrideRepoSeam = {
        upsertClassification: upsertClassification,
        refreshDeviceOverrides: (deviceId) =>
            this.overrideLoader.refreshDeviceOverrides(deviceId)
    };
    readonly #logicalMeterMeaningRepo: LogicalMeterMeaningRepository =
        defaultLogicalMeterMeaningRepository;

    // Foreign or unknown kind ids resolve to null and fail the meter-save validation
    private readonly kindExists = async (
        org: string,
        kindId: string
    ): Promise<boolean> =>
        (await this.devicesHelpers.loadKind(kindId, org)) !== null;

    constructor(
        private readonly queryHandler: QueryHandler,
        private readonly projectionHandler: ProjectionHandler,
        private readonly overnightBaselineHandler: OvernightBaselineHandler,
        private readonly emSyncStream: EmSyncStream,
        private readonly overrideCache: EnergyOverrideCacheService,
        private readonly overrideLoader: EnergyOverrideLoader,
        private readonly commodityRepairRepo: CommodityRepairRepository,
        private readonly audit: AuditFacade,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesHelpers: DevicesReadsFacade
    ) {
        super('energy', {set_config_methods: false, auto_apply_config: false});
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return ENERGY_DESCRIBE;
    }

    @Component.Expose('Query', {params: EnergyQueryParamsSchemaDto})
    @Component.NoPermissions
    async query(
        v: EnergyQueryParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyQueryResponse> {
        const repo = await defaultEnergyRepository();
        // Group-by also takes the meter path, folding per-meter energy with the report's grouper
        if (v.meterIds !== undefined || v.groupBy !== undefined) {
            return handleEnergyMeterQuery(v, sender, {
                repo,
                listMeters: (org) => this.#logicalMeterRepo.list(org)
            });
        }
        return this.queryHandler.handleEnergyQuery(v, sender, repo);
    }

    @Component.Expose('Current', {params: EnergyCurrentParamsSchemaDto})
    @Component.NoPermissions
    async current(
        v: EnergyCurrentParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyCurrentResponse> {
        const repo = await defaultEnergyRepository();
        return handleEnergyCurrent(
            v,
            sender,
            repo,
            (shellyID) => this.devicesRegistry.getDevice(shellyID),
            (org) => this.#logicalMeterRepo.list(org)
        );
    }

    @Component.Expose('Projection', {params: EnergyProjectionParamsSchemaDto})
    @Component.NoPermissions
    async projection(
        v: EnergyProjectionParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyProjectionResponse> {
        const repo = await defaultEnergyRepository();
        return this.projectionHandler.handleEnergyProjection(v, sender, repo);
    }

    @Component.Expose('SyncStatus', {params: EnergySyncStatusParamsSchemaDto})
    @Component.NoPermissions
    async syncStatus(
        v: EnergySyncStatusParamsSchemaDto,
        sender: Caller
    ): Promise<EnergySyncStatusResponse> {
        const repo = await defaultEnergyRepository();
        return handleEnergySyncStatus(v, sender, repo, (shellyID) =>
            this.devicesRegistry.getDevice(shellyID)
        );
    }

    @Component.Expose('RejectedSyncBlocks', {
        params: EnergyRejectedSyncBlocksParamsSchemaDto
    })
    @Component.NoPermissions
    async rejectedSyncBlocks(
        v: EnergyRejectedSyncBlocksParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyRejectedSyncBlocksResponse> {
        const repo = await defaultEnergyRepository();
        return handleRejectedSyncBlocks(
            v,
            sender,
            repo,
            EnergyComponent.rejectedSyncBlockStore
        );
    }

    @Component.Expose('RequeueRejectedSyncBlock')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async requeueRejectedSyncBlock(
        params: unknown,
        sender: Caller
    ): Promise<EnergyRequeueRejectedSyncBlockResponse> {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'update'
        );
        const v = validateOrThrow<EnergyRequeueRejectedSyncBlockParams>(
            params,
            ENERGY_REQUEUE_REJECTED_SYNC_BLOCK_PARAMS_SCHEMA
        );
        const repo = await defaultEnergyRepository();
        return handleRequeueRejectedSyncBlock(
            v,
            sender,
            repo,
            EnergyComponent.rejectedSyncBlockStore,
            (block) => this.emSyncStream.enqueueEmSyncBlock(block)
        );
    }

    @Component.Expose('ListMeasurementPoints', {
        params: EnergyListMeasurementPointsParamsSchemaDto
    })
    @Component.NoPermissions
    async listMeasurementPoints(
        v: EnergyListMeasurementPointsParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyListMeasurementPointsResponse> {
        const repo = await defaultEnergyRepository();
        return handleListMeasurementPoints(v, sender, repo, {
            lookup: (shellyID) => this.devicesRegistry.getDevice(shellyID),
            listMeters: (org) => this.#logicalMeterRepo.list(org)
        });
    }

    @Component.Expose('SetPointOverride', {
        params: EnergySetPointOverrideParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update')
    async setPointOverride(
        v: EnergySetPointOverrideParamsSchemaDto,
        sender: Caller
    ): Promise<EnergySetPointOverrideResponse> {
        return handleSetPointOverride(v, {
            sender,
            repo: this.#pointOverrideRepo,
            overrideCache: this.overrideCache.energyOverrideCache
        });
    }

    @Component.Expose('PreviewCommodityRepair')
    @Component.CrudPermission('devices', 'update')
    @Component.RateLimit('expensive')
    async previewCommodityRepair(
        params: unknown,
        sender: Caller
    ): Promise<EnergyPreviewCommodityRepairResponse> {
        const v = validateOrThrow<EnergyPreviewCommodityRepairParams>(
            params,
            ENERGY_PREVIEW_COMMODITY_REPAIR_PARAMS_SCHEMA
        );
        return handlePreviewCommodityRepair(
            v,
            sender,
            this.commodityRepairRepo
        );
    }

    @Component.Expose('ApplyCommodityRepair', {
        params: EnergyApplyCommodityRepairParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update')
    @Component.RateLimit('expensive')
    async applyCommodityRepair(
        v: EnergyApplyCommodityRepairParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyApplyCommodityRepairResponse> {
        return handleApplyCommodityRepair(v, sender, this.commodityRepairRepo);
    }

    @Component.Expose('GetResetAudit', {
        params: EnergyGetResetAuditParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    async getResetAudit(
        v: EnergyGetResetAuditParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyGetResetAuditResponse> {
        return handleGetResetAudit(v, this.#resetAuditFetcher, sender);
    }

    @Component.Expose('Baseline', {params: EnergyBaselineParamsSchemaDto})
    @Component.CrudPermission('devices', 'read')
    async baseline(
        validated: EnergyBaselineParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyBaselineResponse> {
        return handleEnergyBaseline(validated, sender, {
            fetch: productionBaselineFetcher,
            fetchTemp: productionBaselineTempFetcher,
            fetchChange: productionBaselineChangeFetcher,
            lookup: (shellyID) =>
                productionBaselineLookup(shellyID, this.devicesRegistry)
        });
    }

    @Component.Expose('OvernightBaseline', {
        params: EnergyOvernightBaselineParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    async overnightBaseline(
        validated: EnergyOvernightBaselineParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyOvernightBaselineResponse> {
        const repo = await defaultEnergyRepository();
        return this.overnightBaselineHandler.handleEnergyOvernightBaseline(
            validated,
            sender,
            repo,
            {
                fetchBaseline: productionBaselineFetcher,
                organizationTimeZone: async (organizationId) =>
                    (await organization.getOrganizationProfile(organizationId))
                        .timezoneDefault
            }
        );
    }

    @Component.Expose('ListBaselineExclusions')
    @Component.CrudPermission('devices', 'read')
    async listBaselineExclusions(
        params: unknown,
        sender: Caller
    ): Promise<EnergyListBaselineExclusionsResponse> {
        const validated = validateOrThrow<EnergyListBaselineExclusionsParams>(
            params,
            ENERGY_LIST_BASELINE_EXCLUSIONS_PARAMS_SCHEMA
        );
        return handleListBaselineExclusions(
            validated,
            EnergyComponent.productionBaselineExclusionDeps(sender, this.audit)
        );
    }

    @Component.Expose('SaveBaselineExclusion')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async saveBaselineExclusion(
        params: unknown,
        sender: Caller
    ): Promise<EnergySaveBaselineExclusionResponse> {
        if (namesExistingSetting(params)) {
            await identityAccess.requireTenantWideComponentPermission(
                sender,
                'devices',
                'update'
            );
        }
        const validated = validateOrThrow<EnergySaveBaselineExclusionParams>(
            params,
            ENERGY_SAVE_BASELINE_EXCLUSION_PARAMS_SCHEMA
        );
        return handleSaveBaselineExclusion(
            validated,
            EnergyComponent.productionBaselineExclusionDeps(sender, this.audit)
        );
    }

    @Component.Expose('DeleteBaselineExclusion')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async deleteBaselineExclusion(
        params: unknown,
        sender: Caller
    ): Promise<EnergyDeleteBaselineExclusionResponse> {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'update'
        );
        const validated = validateOrThrow<EnergyDeleteBaselineExclusionParams>(
            params,
            ENERGY_DELETE_BASELINE_EXCLUSION_PARAMS_SCHEMA
        );
        return handleDeleteBaselineExclusion(
            validated,
            EnergyComponent.productionBaselineExclusionDeps(sender, this.audit)
        );
    }

    @Component.Expose('ListLogicalMeters', {
        params: EnergyListLogicalMetersParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    async listLogicalMeters(
        v: EnergyListLogicalMetersParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyListLogicalMetersResponse> {
        return handleListLogicalMeters(v, {
            sender,
            repo: this.#logicalMeterRepo,
            kindExists: this.kindExists,
            energySourceExists: EnergyComponent.productionEnergySourceExists,
            groupExists: EnergyComponent.productionGroupExists,
            locationExists: EnergyComponent.productionLocationExists
        });
    }

    @Component.Expose('SaveLogicalMeter')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async saveLogicalMeter(
        params: unknown,
        sender: Caller
    ): Promise<EnergySaveLogicalMeterResponse> {
        if (namesExistingSetting(params)) {
            await identityAccess.requireTenantWideComponentPermission(
                sender,
                'devices',
                'update'
            );
        }
        const v = validateOrThrow<EnergySaveLogicalMeterParams>(
            params,
            ENERGY_SAVE_LOGICAL_METER_PARAMS_SCHEMA
        );
        return handleSaveLogicalMeter(v, {
            sender,
            repo: this.#logicalMeterRepo,
            kindExists: this.kindExists,
            energySourceExists: EnergyComponent.productionEnergySourceExists,
            groupExists: EnergyComponent.productionGroupExists,
            locationExists: EnergyComponent.productionLocationExists
        });
    }

    @Component.Expose('DeleteLogicalMeter')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async deleteLogicalMeter(
        params: unknown,
        sender: Caller
    ): Promise<EnergyDeleteLogicalMeterResponse> {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'update'
        );
        const v = validateOrThrow<EnergyDeleteLogicalMeterParams>(
            params,
            ENERGY_DELETE_LOGICAL_METER_PARAMS_SCHEMA
        );
        return handleDeleteLogicalMeter(v, {
            sender,
            repo: this.#logicalMeterRepo,
            kindExists: this.kindExists,
            energySourceExists: EnergyComponent.productionEnergySourceExists,
            groupExists: EnergyComponent.productionGroupExists,
            locationExists: EnergyComponent.productionLocationExists
        });
    }

    @Component.Expose('ListLogicalMeterMeaningReviewQueue', {
        params: EnergyListLogicalMeterMeaningReviewQueueParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    async listLogicalMeterMeaningReviewQueue(
        v: EnergyListLogicalMeterMeaningReviewQueueParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyListLogicalMeterMeaningReviewQueueResponse> {
        return handleListLogicalMeterMeaningReviewQueue(
            v,
            this.#logicalMeterMeaningDeps(sender)
        );
    }

    @Component.Expose('ListLogicalMeterMeaningHistory', {
        params: EnergyListLogicalMeterMeaningHistoryParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read')
    async listLogicalMeterMeaningHistory(
        v: EnergyListLogicalMeterMeaningHistoryParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyListLogicalMeterMeaningHistoryResponse> {
        return handleListLogicalMeterMeaningHistory(
            v,
            this.#logicalMeterMeaningDeps(sender)
        );
    }

    @Component.Expose('PreviewLogicalMeterMeaningChange', {
        params: EnergyPreviewLogicalMeterMeaningChangeParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update')
    @Component.RateLimit('expensive')
    async previewLogicalMeterMeaningChange(
        v: EnergyPreviewLogicalMeterMeaningChangeParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyPreviewLogicalMeterMeaningChangeResponse> {
        return handlePreviewLogicalMeterMeaningChange(
            v,
            this.#logicalMeterMeaningDeps(sender)
        );
    }

    @Component.Expose('ApplyLogicalMeterMeaningChange', {
        params: EnergyApplyLogicalMeterMeaningChangeParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update')
    @Component.RateLimit('expensive')
    async applyLogicalMeterMeaningChange(
        v: EnergyApplyLogicalMeterMeaningChangeParamsSchemaDto,
        sender: Caller
    ): Promise<EnergyApplyLogicalMeterMeaningChangeResponse> {
        return handleApplyLogicalMeterMeaningChange(
            v,
            this.#logicalMeterMeaningDeps(sender)
        );
    }

    @Component.Expose('ListMeterConnections')
    @Component.CrudPermission('devices', 'read')
    async listMeterConnections(
        params: unknown,
        sender: Caller
    ): Promise<EnergyListMeterConnectionsResponse> {
        const v = validateOrThrow<EnergyListMeterConnectionsParams>(
            params,
            ENERGY_LIST_METER_CONNECTIONS_PARAMS_SCHEMA
        );
        return handleListMeterConnections(v, this.#meterConnectionDeps(sender));
    }

    @Component.Expose('SaveMeterConnection')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async saveMeterConnection(
        params: unknown,
        sender: Caller
    ): Promise<EnergySaveMeterConnectionResponse> {
        if (namesExistingSetting(params)) {
            await identityAccess.requireTenantWideComponentPermission(
                sender,
                'devices',
                'update'
            );
        }
        const v = validateOrThrow<EnergySaveMeterConnectionParams>(
            params,
            ENERGY_SAVE_METER_CONNECTION_PARAMS_SCHEMA
        );
        return handleSaveMeterConnection(v, this.#meterConnectionDeps(sender));
    }

    @Component.Expose('DeleteMeterConnection')
    @Component.CrudPermission('devices', 'update', NOT_A_DEVICE_ID)
    async deleteMeterConnection(
        params: unknown,
        sender: Caller
    ): Promise<EnergyDeleteMeterConnectionResponse> {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'devices',
            'update'
        );
        const v = validateOrThrow<EnergyDeleteMeterConnectionParams>(
            params,
            ENERGY_DELETE_METER_CONNECTION_PARAMS_SCHEMA
        );
        return handleDeleteMeterConnection(
            v,
            this.#meterConnectionDeps(sender)
        );
    }

    // The edge's meterId must be a logical meter in the org
    #meterConnectionDeps(sender: Caller) {
        return {
            sender,
            repo: this.#meterConnectionRepo,
            listOrgMeterIds: async (org: string) =>
                (await this.#logicalMeterRepo.list(org)).map((m) => m.id)
        };
    }

    #logicalMeterMeaningDeps(sender: Caller) {
        return {
            sender,
            repo: this.#logicalMeterMeaningRepo,
            meterForId: async (organizationId: string, meterId: number) =>
                (await this.#logicalMeterRepo.list(organizationId)).find(
                    (meter) => meter.id === meterId
                ) ?? null,
            listMeters: (organizationId: string) =>
                this.#logicalMeterRepo.list(organizationId),
            canAccessDevice: async (
                deviceId: number,
                operation: 'read' | 'update'
            ) => {
                const device = this.devicesRegistry
                    .getAll()
                    .find((candidate) => candidate.id === deviceId);
                return Boolean(
                    device &&
                        sender.evaluateComponentPermission({
                            component: 'devices',
                            operation,
                            itemId: device.shellyID
                        })
                );
            },
            kindExists: this.kindExists
        };
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    private static productionBaselineExclusionDeps(
        sender: Caller,
        audit: AuditFacade
    ): BaselineExclusionHandlerDeps {
        return {
            sender,
            repo: {
                list: listBaselineExclusions,
                save: saveBaselineExclusion,
                remove: deleteBaselineExclusion
            },
            audit: (entry) => {
                void audit.log(entry);
            }
        };
    }
}
