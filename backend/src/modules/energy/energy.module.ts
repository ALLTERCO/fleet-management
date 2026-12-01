import {AuditFacadeModule} from '@modules/audit/public/auditFacade.module';
import {DeviceConnectionModule} from '@modules/device-connection/device-connection.module';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {DevicesReportReadFacade} from '@modules/devices/public/facade/devices.reportRead.facade';
import {Module} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {callMethod, rawCall} from '@platform/database/PostgresProvider';
import {RedisModule} from '@platform/redis/redis.module';

import {CarbonRepository} from './adapters/repositories/carbonRepository';
import {CommodityRepairRepository} from './adapters/repositories/commodityRepairRepository';
import {
    defaultEnergyRepository,
    reportJobEnergyRepository
} from './adapters/repositories/energyRepository';
import {GasConversionRepository} from './adapters/repositories/gasConversionRepository';
import {ItaliaPoolRegisterRepository} from './adapters/repositories/italiaPoolRegisterRepository';
import {LiveTariffRepository} from './adapters/repositories/liveTariffRepository';
import {SensorRepository} from './adapters/repositories/sensorRepository';
import {TariffRepository} from './adapters/repositories/tariffRepository';
import {EnergyGasConversionRpc} from './api/rpc/energyGasConversion.rpc';
import {EnergyTariffRpc} from './api/rpc/energyTariff.rpc';
import {BillingQuote} from './application/services/billing/billingQuote';
import {CounterTotal} from './application/services/billing/counterTotal';
import {CarbonBreakdownHandler} from './application/services/carbon/carbonBreakdownHandler';
import {BillActualComponent} from './application/services/component/billActualComponent';
import {CarbonComponent} from './application/services/component/carbonComponent';
import {EnergyComponent} from './application/services/component/energyComponent';
import {EmRecordRows} from './application/services/device/emRecordRows';
import {EmSyncCoalescer} from './application/services/device/emSyncCoalescer';
import {EmSyncDrainer} from './application/services/device/emSyncDrainer';
import {EmSyncPullAdmissionService} from './application/services/device/emSyncPullAdmission';
import {EmSyncPullWriter} from './application/services/device/emSyncPullWriter';
import {EmSyncStream} from './application/services/device/emSyncStream';
import {EmCompletenessService} from './application/services/emCompletenessService';
import {
    EmCounterReadingQueue,
    emCounterReadingQueueOptionsProvider
} from './application/services/emCounterReadingQueue';
import {EmLiveDebugCaptureService} from './application/services/emLiveDebugCapture';
import {EmStatsOverflowDrainer} from './application/services/emStatsOverflowDrainer';
import {EmStatsQueueService} from './application/services/emStatsQueue';
import {CostDayJobService} from './application/services/energy/costDayJobService';
import {CostDayRead} from './application/services/energy/costDayRead';
import {EnergyCostBudgetSpend} from './application/services/energy/energyCostBudgetSpend.service';
import {EnergyTotalsJobService} from './application/services/energy/energyTotalsJobService';
import {EnergyTotalsRead} from './application/services/energy/energyTotalsRead';
import {ExportJobStore} from './application/services/energy/exportJobStore';
import {OvernightBaselineHandler} from './application/services/energy/overnightBaselineHandler';
import {PricingFold} from './application/services/energy/pricingFold';
import {ProjectionHandler} from './application/services/energy/projectionHandler';
import {QueryCache} from './application/services/energy/queryCache';
import {QueryHandler} from './application/services/energy/queryHandler';
import {QueryPricing} from './application/services/energy/queryPricing';
import {EnergyClassifierCacheService} from './application/services/energyClassifierCache';
import {EmSyncNullPorts} from './application/services/energyEmSyncNullPorts.service';
import {EnergyOverrideCacheService} from './application/services/energyOverrideCache';
import {EnergyOverrideLoader} from './application/services/energyOverrideLoader';
import {EnergyRevision} from './application/services/energyRevision';
import {EnergyRollup} from './application/services/energyRollup';
import {EnergyGasConversionAdminService} from './application/services/gasConversion/energyGasConversionAdmin.service';
import {CarbonResolver} from './application/services/report/carbonResolver';
import {ElectricityMapsProvider} from './application/services/report/electricityMapsProvider';
import {GetHourlyCarbonProvider} from './application/services/report/getHourlyCarbonProvider';
import {ShellyEmHandler} from './application/services/shellyEmHandler';
import {OperatingHoursService} from './application/utils/operatingHoursService';
import {BaselineScheduler} from './application/workers/baselineScheduler';
import {EmCompletenessScheduler} from './application/workers/emCompletenessScheduler';
import {EnergyCostDayScheduler} from './application/workers/energyCostDayScheduler';
import {EnergyRollupWorkers} from './application/workers/energyRollupWorker';
import {EnergyTotalsScheduler} from './application/workers/energyTotalsScheduler';
import {LiveTariffPullScheduler} from './application/workers/tariff/liveTariffPullScheduler';
import {EnergyFacade} from './public/facade/energy.facade';
import {EnergyReportExportFacade} from './public/facade/energy.reportExport.facade';
import {EnergyReportReadFacade} from './public/facade/energy.reportRead.facade';

import type {CarbonDbCaller} from './application/types/energyCarbonRepository.types';
import type {SensorDbCaller} from './application/types/energySensorRepository.types';
import type {DbCaller} from './public/types/energy.statsRow.types';

export {GAS_CONVERSION_RPC, TARIFF_RPC} from './api/dto/energyRpc.dto';
export {setEnergyBillCounterHoldAlerts} from './application/services/ports/billCounterHoldAlerts.slot';
export {setEnergyReportCompleteness} from './application/services/ports/reportCompleteness.slot';
export {setEnergyReportPricing} from './application/services/ports/reportPricing.slot';
export {setEnergyReportSettings} from './application/services/ports/reportSettings.slot';
export {EnergyBillCounterHoldAlerts} from './public/ports/energy.billCounterHoldAlerts.port';
export {EnergyDashboardCarbon} from './public/ports/energy.dashboardCarbon.port';
export {EnergyReportCompleteness} from './public/ports/energy.reportCompleteness.port';
export {EnergyReportPricing} from './public/ports/energy.reportPricing.port';
export {EnergyReportSettings} from './public/ports/energy.reportSettings.port';

/** Energy's door: provides and exports the facade class. */
@Module({
    imports: [DeviceConnectionModule, RedisModule, AuditFacadeModule],
    providers: [
        DevicesReadsFacade,
        DevicesRegistryFacade,
        DevicesReportReadFacade,
        EmSyncNullPorts,
        {
            provide: 'DEFAULT_ENERGY_REPOSITORY',
            useFactory: () => defaultEnergyRepository()
        },
        {
            provide: 'REPORT_JOB_ENERGY_REPOSITORY',
            useFactory: () => reportJobEnergyRepository()
        },
        {
            provide: TariffRepository,
            useFactory: () =>
                new TariffRepository({
                    callDb: callMethod as DbCaller
                })
        },
        {
            provide: SensorRepository,
            useFactory: () =>
                new SensorRepository({
                    callDb: callMethod as SensorDbCaller,
                    totalsRead: tuning.sensorCapture.totalsRead
                })
        },
        {
            provide: LiveTariffRepository,
            useFactory: () =>
                new LiveTariffRepository({
                    callDb: callMethod as DbCaller
                })
        },
        {
            provide: ItaliaPoolRegisterRepository,
            useFactory: () =>
                new ItaliaPoolRegisterRepository({
                    callDb: callMethod as DbCaller
                })
        },
        {
            provide: GasConversionRepository,
            useFactory: () =>
                new GasConversionRepository(callMethod as DbCaller)
        },
        {
            provide: CarbonRepository,
            useFactory: () =>
                new CarbonRepository({
                    callDb: callMethod as CarbonDbCaller
                })
        },
        {
            provide: CommodityRepairRepository,
            useFactory: (energyRevision: EnergyRevision) =>
                new CommodityRepairRepository(rawCall, energyRevision),
            inject: [EnergyRevision]
        },
        emCounterReadingQueueOptionsProvider,
        EmCounterReadingQueue,
        EmLiveDebugCaptureService,
        EmRecordRows,
        EmStatsQueueService,
        EmSyncCoalescer,
        EmSyncPullAdmissionService,
        EmSyncPullWriter,
        EmSyncStream,
        EnergyClassifierCacheService,
        EnergyOverrideCacheService,
        EnergyRevision,
        EnergyRollup,
        ShellyEmHandler,
        BillActualComponent,
        CarbonComponent,
        EnergyComponent,
        EnergyGasConversionAdminService,
        EnergyGasConversionRpc,
        EnergyTariffRpc,
        BillingQuote,
        CounterTotal,
        CarbonBreakdownHandler,
        CarbonResolver,
        CostDayRead,
        ElectricityMapsProvider,
        EnergyCostBudgetSpend,
        EnergyTotalsRead,
        ExportJobStore,
        GetHourlyCarbonProvider,
        OvernightBaselineHandler,
        ProjectionHandler,
        QueryCache,
        QueryHandler,
        PricingFold,
        QueryPricing,
        EnergyFacade,
        EnergyReportReadFacade,
        EnergyReportExportFacade,
        BaselineScheduler,
        CostDayJobService,
        EmCompletenessService,
        EmCompletenessScheduler,
        EmStatsOverflowDrainer,
        EmSyncDrainer,
        EnergyCostDayScheduler,
        EnergyOverrideLoader,
        EnergyRollupWorkers,
        EnergyTotalsJobService,
        EnergyTotalsScheduler,
        LiveTariffPullScheduler,
        OperatingHoursService
    ],
    exports: [
        EnergyFacade,
        EnergyReportReadFacade,
        EnergyReportExportFacade,
        EmCounterReadingQueue,
        EmLiveDebugCaptureService,
        EmStatsOverflowDrainer,
        EmStatsQueueService,
        EmSyncDrainer,
        EnergyClassifierCacheService,
        EnergyOverrideCacheService,
        EnergyRevision,
        EnergyRollup,
        EnergyRollupWorkers,
        ShellyEmHandler,
        OperatingHoursService,
        CarbonRepository,
        CarbonResolver,
        ExportJobStore,
        GasConversionRepository,
        GetHourlyCarbonProvider,
        ItaliaPoolRegisterRepository,
        LiveTariffRepository,
        QueryHandler,
        QueryPricing,
        SensorRepository,
        TariffRepository
    ]
})
export class EnergyModule {}
