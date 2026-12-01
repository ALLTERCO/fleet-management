// Report read facade types; each names the internal type so reports skip energy internals
import type * as EnergyRepositoryModule from '../../adapters/repositories/energyRepository';
import type * as CarbonTypes from '../../application/types/energyCarbon.types';
import type * as CarbonSourceAttributionTypes from '../../application/types/energyCarbonSourceAttribution.types';
import type * as MeterQueryTypes from '../../application/types/energyMeterQuery.types';
import type * as OperatingHoursModule from '../../application/types/energyOperatingHours.types';
import type * as EnergyRepositoryModuleTypes from '../../application/types/energyRepository.types';
import type * as SensorRepositoryTypes from '../../application/types/energySensorRepository.types';
import type * as StreamingExportTypes from '../../application/types/energyStreamingExport.types';
import type * as TariffBlockChargesTypes from '../../application/types/energyTariffBlockCharges.types';
import type * as TariffQuantityTypes from '../../application/types/energyTariffQuantity.types';

/** The energy repository the report engines read rollups and gaps from. */
export type EnergyRepository = EnergyRepositoryModule.EnergyRepository;
/** One 15-minute energy row per device channel. */
export type Energy15minByChannelRow =
    EnergyRepositoryModuleTypes.Energy15minByChannelRow;
/** One incomplete rollup range of an energy meter. */
export type EmIncompleteRange = EnergyRepositoryModuleTypes.EmIncompleteRange;
/** The rollup backlog inside a scope. */
export type RollupBacklogInScope =
    EnergyRepositoryModuleTypes.RollupBacklogInScope;
/** One sensor events row. */
export type SensorEventsRow = SensorRepositoryTypes.SensorEventsRow;
/** One numeric sensor row. */
export type SensorNumericRow = SensorRepositoryTypes.SensorNumericRow;
/** The metric (commodity, unit, quantity kind) a tariff prices. */
export type TariffQuantityMetric = TariffQuantityTypes.TariffQuantityMetric;
/** Block prices indexed for a billing period. */
export type BlockPriceIndex = TariffBlockChargesTypes.BlockPriceIndex;
export type CarbonResult = CarbonTypes.CarbonResult;
export type CarbonSourceBreakdown =
    CarbonSourceAttributionTypes.CarbonSourceBreakdown;
/** One column of a formatted export. */
export type FormattedExportColumn = StreamingExportTypes.FormattedExportColumn;
/** One export gap query. */
export type ExportGapSpec = StreamingExportTypes.ExportGapSpec;
/** One channel energy row of a logical meter query. */
export type ChannelEnergyRow = MeterQueryTypes.ChannelEnergyRow;
/** An organization's weekly operating hours. */
export type OperatingHours = OperatingHoursModule.OperatingHours;
