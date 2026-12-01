// Export job, download and streaming helpers for reports; each method forwards internally

import {Injectable} from '@nestjs/common';

import {defaultEnergyRepository} from '../../adapters/repositories/energyRepository';
import {
    bindExportPrincipal,
    unbindExportOwner
} from '../../application/services/energy/exportHandler';
import * as ExportJobStore from '../../application/services/energy/exportJobStore';
import {
    readExportGapSources,
    readExportGaps
} from '../../application/services/energy/queryHandler';
import {
    buildDirectFormattedRollupSql,
    buildRawExportSql,
    exportCompleteSql,
    exportGapsCteSql
} from '../../application/services/energy/streamingExport';
import {
    streamFormattedReportToGzip,
    streamSelectCsvRows,
    streamSelectCsvRowsWithClient
} from '../../application/services/energy/streamingExportRunner';
import {downloadUrlFor} from '../../application/utils/energyExportHandler.util';
import {virtualDeviceAliasSql} from '../../application/utils/energyStreamingExport.util';

/** What the reports module uses from energy to run, stream and track report exports. */
@Injectable()
export class EnergyReportExportFacade {
    // ExportJobStore keeps no state beyond a logger, so one instance here is the same as the Nest one.
    private readonly jobStore = new ExportJobStore.ExportJobStore();

    /** Forwards to ExportJobStore.updateExportProgress. */
    public updateExportProgress(
        ...args: Parameters<
            ExportJobStore.ExportJobStore['updateExportProgress']
        >
    ) {
        return this.jobStore.updateExportProgress(...args);
    }

    /** Forwards to defaultEnergyRepository. */
    public defaultEnergyRepository(
        ...args: Parameters<typeof defaultEnergyRepository>
    ) {
        return defaultEnergyRepository(...args);
    }

    public downloadUrlFor(...args: Parameters<typeof downloadUrlFor>) {
        return downloadUrlFor(...args);
    }

    /** Forwards to bindExportPrincipal. */
    public bindExportPrincipal(
        ...args: Parameters<typeof bindExportPrincipal>
    ) {
        return bindExportPrincipal(...args);
    }

    /** Forwards to unbindExportOwner. */
    public unbindExportOwner(...args: Parameters<typeof unbindExportOwner>) {
        return unbindExportOwner(...args);
    }

    /** Forwards to cancelExportJob. */
    public cancelExportJob(
        ...args: Parameters<typeof ExportJobStore.cancelExportJob>
    ) {
        return ExportJobStore.cancelExportJob(...args);
    }

    public isExportCancelled(
        ...args: Parameters<typeof ExportJobStore.isExportCancelled>
    ) {
        return ExportJobStore.isExportCancelled(...args);
    }

    /** Forwards to markExportFailed. */
    public markExportFailed(
        ...args: Parameters<typeof ExportJobStore.markExportFailed>
    ) {
        return ExportJobStore.markExportFailed(...args);
    }

    /** Forwards to markExportReady. */
    public markExportReady(
        ...args: Parameters<typeof ExportJobStore.markExportReady>
    ) {
        return ExportJobStore.markExportReady(...args);
    }

    /** Forwards to claimExportJobKey. */
    public claimExportJobKey(
        ...args: Parameters<typeof ExportJobStore.claimExportJobKey>
    ) {
        return ExportJobStore.claimExportJobKey(...args);
    }

    /** Forwards to createExportJob. */
    public createExportJob(
        ...args: Parameters<typeof ExportJobStore.createExportJob>
    ) {
        return ExportJobStore.createExportJob(...args);
    }

    /** Forwards to deleteExportJob. */
    public deleteExportJob(
        ...args: Parameters<typeof ExportJobStore.deleteExportJob>
    ) {
        return ExportJobStore.deleteExportJob(...args);
    }

    /** Forwards to releaseExportJobKey. */
    public releaseExportJobKey(
        ...args: Parameters<typeof ExportJobStore.releaseExportJobKey>
    ) {
        return ExportJobStore.releaseExportJobKey(...args);
    }

    /** Forwards to streamSelectCsvRowsWithClient. */
    public streamSelectCsvRowsWithClient(
        ...args: Parameters<typeof streamSelectCsvRowsWithClient>
    ) {
        return streamSelectCsvRowsWithClient(...args);
    }

    /** Forwards to streamFormattedReportToGzip. */
    public streamFormattedReportToGzip(
        ...args: Parameters<typeof streamFormattedReportToGzip>
    ) {
        return streamFormattedReportToGzip(...args);
    }

    /** Forwards to streamSelectCsvRows. */
    public streamSelectCsvRows(
        ...args: Parameters<typeof streamSelectCsvRows>
    ) {
        return streamSelectCsvRows(...args);
    }

    /** Forwards to readExportGapSources. */
    public readExportGapSources(
        ...args: Parameters<typeof readExportGapSources>
    ) {
        return readExportGapSources(...args);
    }

    /** Forwards to readExportGaps. */
    public readExportGaps(...args: Parameters<typeof readExportGaps>) {
        return readExportGaps(...args);
    }

    /** Forwards to buildDirectFormattedRollupSql. */
    public buildDirectFormattedRollupSql(
        ...args: Parameters<typeof buildDirectFormattedRollupSql>
    ) {
        return buildDirectFormattedRollupSql(...args);
    }

    /** Forwards to buildRawExportSql. */
    public buildRawExportSql(...args: Parameters<typeof buildRawExportSql>) {
        return buildRawExportSql(...args);
    }

    /** Forwards to exportCompleteSql. */
    public exportCompleteSql(...args: Parameters<typeof exportCompleteSql>) {
        return exportCompleteSql(...args);
    }

    /** Forwards to exportGapsCteSql. */
    public exportGapsCteSql(...args: Parameters<typeof exportGapsCteSql>) {
        return exportGapsCteSql(...args);
    }

    /** Forwards to virtualDeviceAliasSql. */
    public virtualDeviceAliasSql(
        ...args: Parameters<typeof virtualDeviceAliasSql>
    ) {
        return virtualDeviceAliasSql(...args);
    }
}
