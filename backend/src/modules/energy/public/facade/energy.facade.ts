// Energy functions for other modules; each method forwards to an internal function
import {Injectable} from '@nestjs/common';

import {
    countOpenRejectedBlocksAll,
    countOpenRejectedBlocksByOrg
} from '../../adapters/repositories/emSyncRejectedRepository';
import {listLogicalMeters} from '../../adapters/repositories/logicalMeterRepository';
import {EmSyncStream} from '../../application/services/device/emSyncStream';
import {EnergyCostBudgetSpend} from '../../application/services/energy/energyCostBudgetSpend.service';
import {
    bindExportPrincipal,
    isExportOwner,
    unbindExportOwner
} from '../../application/services/energy/exportHandler';
import * as ExportJobStore from '../../application/services/energy/exportJobStore';
import {deviceMeasurementPoints} from '../../application/services/energy/measurementPoints';
import {senderCanCrossOrganizations} from '../../application/services/energy/queryHandler';
import {positiveDelta} from '../../application/services/energyCapture';
import {meterLiveWatts} from '../../application/utils/energy/liveMeterPower.utils';
import {devicePowerChannels} from '../../application/utils/energy/livePowerChannels.utils';
import {downloadUrlFor} from '../../application/utils/energyExportHandler.util';
import {mergeMeasurementPoints} from '../../application/utils/energyMeasurementPoints.util';

import type {EnergyLogicalMeter} from '@contracts/energy';
import type {
    CostBudgetSpend,
    CostBudgetSpendConfig
} from '../types/energy.costBudgetSpend.types';
import type {
    ExportJob,
    ExportJobOwner,
    ExportPrincipal
} from '../types/energy.exportJob.types';
import type {
    DeviceLive,
    DeviceStatusView,
    MeterDeviceChannels,
    MeterLiveResult,
    PowerChannel
} from '../types/energy.live.types';
import type {
    MeasurementPointFact,
    MeasurementPointMergeInput,
    MeasurementPointSource,
    MergedMeasurementPoint
} from '../types/energy.measurementPoints.types';
import type {SenderCapabilities} from '../types/energy.query.types';

/** What other modules take from energy. */
@Injectable()
export class EnergyFacade {
    public constructor(
        private readonly costBudgetSpend: EnergyCostBudgetSpend,
        private readonly emSyncStream: EmSyncStream
    ) {}

    /** The organization's logical meters as of a moment (default: now). */
    public listLogicalMeters(
        org: string,
        groupId?: number,
        locationId?: number,
        asOf?: Date | string
    ): Promise<EnergyLogicalMeter[]> {
        return listLogicalMeters(org, groupId, locationId, asOf);
    }

    /** Every live active-power reading of an online device, per channel. */
    public devicePowerChannels(dev: DeviceStatusView): PowerChannel[] {
        return devicePowerChannels(dev);
    }

    /** The measurement points a cached device snapshot offers. */
    public deviceMeasurementPoints(
        dev: MeasurementPointSource
    ): MeasurementPointFact[] {
        return deviceMeasurementPoints(dev);
    }

    /** A device's history and live measurement points merged into one list. */
    public mergeMeasurementPoints(
        input: MeasurementPointMergeInput
    ): MergedMeasurementPoint[] {
        return mergeMeasurementPoints(input);
    }

    /** Live watts per logical meter, their total and the online devices. */
    public meterLiveWatts(
        meters: ReadonlyArray<MeterDeviceChannels>,
        deviceLive: ReadonlyMap<number, DeviceLive>
    ): MeterLiveResult {
        return meterLiveWatts(meters, deviceLive);
    }

    /** Whether the sender may query across organizations. */
    public senderCanCrossOrganizations(
        sender: Pick<SenderCapabilities, 'canCrossOrganizations'>
    ): boolean {
        return senderCanCrossOrganizations(sender);
    }

    /** Whether the user (and organization) owns the export file. */
    public isExportOwner(
        filename: string,
        userId: string,
        organizationId?: string
    ): Promise<boolean> {
        return isExportOwner(filename, userId, organizationId);
    }

    /** The owner-bound download URL of a report file. */
    public downloadUrlFor(fileOrPath: string): string {
        return downloadUrlFor(fileOrPath);
    }

    /** Bind a report file to its user and organization. */
    public bindExportPrincipal(
        filename: string,
        principal: ExportPrincipal,
        ttlSec?: number
    ): Promise<void> {
        return bindExportPrincipal(filename, principal, ttlSec);
    }

    /** Drop the owner binding of a report file. */
    public unbindExportOwner(filename: string): Promise<void> {
        return unbindExportOwner(filename);
    }

    /** The status record of a report export job, or null. */
    public getExportJob(jobId: string): Promise<ExportJob | null> {
        return ExportJobStore.getExportJob(jobId);
    }

    /** Remove the status record of a report export job. */
    public deleteExportJob(jobId: string): Promise<void> {
        return ExportJobStore.deleteExportJob(jobId);
    }

    /** Cancel the owner's report export job; null when not theirs. */
    public cancelExportJob(owner: ExportJobOwner): Promise<ExportJob | null> {
        return ExportJobStore.cancelExportJob(owner);
    }

    /** Number of open rejected sync blocks over all organizations. */
    public countOpenRejectedBlocksAll(): Promise<number> {
        return countOpenRejectedBlocksAll();
    }

    /** Number of open rejected sync blocks per organization id. */
    public countOpenRejectedBlocksByOrg(): Promise<Map<string, number>> {
        return countOpenRejectedBlocksByOrg();
    }

    /** Id of the oldest entry in the energy sync stream, or null. */
    public readEmSyncOldestId(): Promise<string | null> {
        return this.emSyncStream.readEmSyncOldestId();
    }

    /** A device's recorded import spend in the current billing period, or null. */
    public readCostBudgetSpend(
        organizationId: string,
        device: {id: number; shellyID: string},
        now: Date,
        config: CostBudgetSpendConfig
    ): Promise<CostBudgetSpend | null> {
        return this.costBudgetSpend.readActualCostBudgetSpend(
            organizationId,
            device,
            now,
            config
        );
    }

    /** The positive difference current - last, or null when not positive. */
    public positiveDelta(current: number, last: number): number | null {
        return positiveDelta(current, last);
    }
}
