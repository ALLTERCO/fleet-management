// Tariff, carbon, repository and meter reads for reports; each method forwards internally

import {Injectable} from '@nestjs/common';

import {resolveBillActualForReport} from '../../adapters/repositories/billActualsRepository';
import {
    defaultEnergyRepository,
    reportJobDbCaller,
    reportJobEnergyRepository
} from '../../adapters/repositories/energyRepository';
import {
    listLogicalMeterMeanings,
    listLogicalMeters
} from '../../adapters/repositories/logicalMeterRepository';
import {attributeMeterEnergy} from '../../application/services/energy/meterQuery';
import {loadEnergySyncStatus} from '../../application/services/energy/syncStatusHandler';
import {prepareGasReportConversion} from '../../application/services/report/gasReportConversion';
import {
    blockBucketsFromRows,
    buildBlockPriceIndex
} from '../../application/services/report/tariffBlockCharges';
import {calculateTariffComponents} from '../../application/services/report/tariffComponents';
import {
    calculateTariffDemandCharges,
    completeTariffDemandPeriodKeys
} from '../../application/services/report/tariffDemandCharges';
import {
    resolveTariffPricing,
    tariffContractCovers
} from '../../application/services/report/tariffResolver';
import {sumLiveLoad} from '../../application/utils/energy/liveLoad.utils';
import {computeCarbon} from '../../application/utils/energyCarbonReport.util';
import {computeCarbonSourceBreakdown} from '../../application/utils/energyCarbonSourceAttribution.util';
import {
    meteredRowsOrZero,
    readMeteredZeroRows
} from '../../application/utils/energyMeteredZero.util';
import {
    groupMeterRows,
    meterMetric
} from '../../application/utils/energyMeterGrouping.util';
import {
    hasBlockedRollup,
    rollupBacklogTotal
} from '../../application/utils/energyRepository.util';
import {evaluateCarbonBudget} from '../../application/utils/report/carbonBudget.utils';
import {
    defaultBilledUnit,
    quantityMetric,
    rawQuantityMetric,
    storedQuantityToBilled,
    tagsForQuantityMetric,
    tariffBilledUnit,
    tariffCommodity,
    tariffQuantityMetric
} from '../../application/utils/report/tariffQuantity.utils';
import {
    calculateTariffTaxes,
    effectiveTariffTaxes
} from '../../application/utils/report/tariffTaxes.utils';

/** What the reports module reads from energy: tariffs, quantities, carbon, meters and the energy repository. */
@Injectable()
export class EnergyReportReadFacade {
    /** Forwards to calculateTariffTaxes. */
    public calculateTariffTaxes(
        ...args: Parameters<typeof calculateTariffTaxes>
    ) {
        return calculateTariffTaxes(...args);
    }

    /** Forwards to effectiveTariffTaxes. */
    public effectiveTariffTaxes(
        ...args: Parameters<typeof effectiveTariffTaxes>
    ) {
        return effectiveTariffTaxes(...args);
    }

    /** Forwards to sumLiveLoad. */
    public sumLiveLoad(...args: Parameters<typeof sumLiveLoad>) {
        return sumLiveLoad(...args);
    }

    /** Forwards to listLogicalMeters. */
    public listLogicalMeters(...args: Parameters<typeof listLogicalMeters>) {
        return listLogicalMeters(...args);
    }

    /** Forwards to listLogicalMeterMeanings. */
    public listLogicalMeterMeanings(
        ...args: Parameters<typeof listLogicalMeterMeanings>
    ) {
        return listLogicalMeterMeanings(...args);
    }

    /** Forwards to storedQuantityToBilled. */
    public storedQuantityToBilled(
        ...args: Parameters<typeof storedQuantityToBilled>
    ) {
        return storedQuantityToBilled(...args);
    }

    /** Forwards to tariffQuantityMetric. */
    public tariffQuantityMetric(
        ...args: Parameters<typeof tariffQuantityMetric>
    ) {
        return tariffQuantityMetric(...args);
    }

    /** Forwards to tagsForQuantityMetric. */
    public tagsForQuantityMetric(
        ...args: Parameters<typeof tagsForQuantityMetric>
    ) {
        return tagsForQuantityMetric(...args);
    }

    /** Forwards to defaultBilledUnit. */
    public defaultBilledUnit(...args: Parameters<typeof defaultBilledUnit>) {
        return defaultBilledUnit(...args);
    }

    public quantityMetric(...args: Parameters<typeof quantityMetric>) {
        return quantityMetric(...args);
    }

    /** Forwards to rawQuantityMetric. */
    public rawQuantityMetric(...args: Parameters<typeof rawQuantityMetric>) {
        return rawQuantityMetric(...args);
    }

    /** Forwards to tariffBilledUnit. */
    public tariffBilledUnit(...args: Parameters<typeof tariffBilledUnit>) {
        return tariffBilledUnit(...args);
    }

    public tariffCommodity(...args: Parameters<typeof tariffCommodity>) {
        return tariffCommodity(...args);
    }

    /** Forwards to calculateTariffComponents. */
    public calculateTariffComponents(
        ...args: Parameters<typeof calculateTariffComponents>
    ) {
        return calculateTariffComponents(...args);
    }

    /** Forwards to calculateTariffDemandCharges. */
    public calculateTariffDemandCharges(
        ...args: Parameters<typeof calculateTariffDemandCharges>
    ) {
        return calculateTariffDemandCharges(...args);
    }

    /** Forwards to completeTariffDemandPeriodKeys. */
    public completeTariffDemandPeriodKeys(
        ...args: Parameters<typeof completeTariffDemandPeriodKeys>
    ) {
        return completeTariffDemandPeriodKeys(...args);
    }

    public computeCarbon(...args: Parameters<typeof computeCarbon>) {
        return computeCarbon(...args);
    }

    /** Forwards to computeCarbonSourceBreakdown. */
    public computeCarbonSourceBreakdown(
        ...args: Parameters<typeof computeCarbonSourceBreakdown>
    ) {
        return computeCarbonSourceBreakdown(...args);
    }

    /** Forwards to evaluateCarbonBudget. */
    public evaluateCarbonBudget(
        ...args: Parameters<typeof evaluateCarbonBudget>
    ) {
        return evaluateCarbonBudget(...args);
    }

    /** Forwards to defaultEnergyRepository. */
    public defaultEnergyRepository(
        ...args: Parameters<typeof defaultEnergyRepository>
    ) {
        return defaultEnergyRepository(...args);
    }

    /** Forwards to hasBlockedRollup. */
    public hasBlockedRollup(...args: Parameters<typeof hasBlockedRollup>) {
        return hasBlockedRollup(...args);
    }

    /** Forwards to reportJobDbCaller. */
    public reportJobDbCaller(...args: Parameters<typeof reportJobDbCaller>) {
        return reportJobDbCaller(...args);
    }

    /** Forwards to reportJobEnergyRepository. */
    public reportJobEnergyRepository(
        ...args: Parameters<typeof reportJobEnergyRepository>
    ) {
        return reportJobEnergyRepository(...args);
    }

    /** Forwards to rollupBacklogTotal. */
    public rollupBacklogTotal(...args: Parameters<typeof rollupBacklogTotal>) {
        return rollupBacklogTotal(...args);
    }

    /** Forwards to blockBucketsFromRows. */
    public blockBucketsFromRows(
        ...args: Parameters<typeof blockBucketsFromRows>
    ) {
        return blockBucketsFromRows(...args);
    }

    /** Forwards to buildBlockPriceIndex. */
    public buildBlockPriceIndex(
        ...args: Parameters<typeof buildBlockPriceIndex>
    ) {
        return buildBlockPriceIndex(...args);
    }

    /** Forwards to resolveTariffPricing. */
    public resolveTariffPricing(
        ...args: Parameters<typeof resolveTariffPricing>
    ) {
        return resolveTariffPricing(...args);
    }

    /** Forwards to tariffContractCovers. */
    public tariffContractCovers(
        ...args: Parameters<typeof tariffContractCovers>
    ) {
        return tariffContractCovers(...args);
    }

    /** Forwards to meteredRowsOrZero. */
    public meteredRowsOrZero(...args: Parameters<typeof meteredRowsOrZero>) {
        return meteredRowsOrZero(...args);
    }

    /** Forwards to readMeteredZeroRows. */
    public readMeteredZeroRows(
        ...args: Parameters<typeof readMeteredZeroRows>
    ) {
        return readMeteredZeroRows(...args);
    }

    /** Forwards to loadEnergySyncStatus. */
    public loadEnergySyncStatus(
        ...args: Parameters<typeof loadEnergySyncStatus>
    ) {
        return loadEnergySyncStatus(...args);
    }

    /** Forwards to prepareGasReportConversion. */
    public prepareGasReportConversion(
        ...args: Parameters<typeof prepareGasReportConversion>
    ) {
        return prepareGasReportConversion(...args);
    }

    /** Forwards to resolveBillActualForReport. */
    public resolveBillActualForReport(
        ...args: Parameters<typeof resolveBillActualForReport>
    ) {
        return resolveBillActualForReport(...args);
    }

    /** Forwards to groupMeterRows. */
    public groupMeterRows(...args: Parameters<typeof groupMeterRows>) {
        return groupMeterRows(...args);
    }

    public meterMetric(...args: Parameters<typeof meterMetric>) {
        return meterMetric(...args);
    }

    /** Forwards to attributeMeterEnergy. */
    public attributeMeterEnergy(
        ...args: Parameters<typeof attributeMeterEnergy>
    ) {
        return attributeMeterEnergy(...args);
    }
}
