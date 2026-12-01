import {Module} from '@nestjs/common';

import {AlertsNotificationsModule} from '../alerts-notifications/alerts-notifications.module';
import {DevicesEventsFacade} from '../devices/public/facade/devices.events.facade';
import {DevicesReportReadFacade} from '../devices/public/facade/devices.reportRead.facade';
import {EnergyModule} from '../energy/energy.module';
import {IdentityAccessModule} from '../identity-access/identity-access.module';
import {PlacesDashboardsModule} from '../places-dashboards/places-dashboards.module';
import {VirtualDevicesReadsFacade} from '../virtual-devices/public/facade/virtualDevices.reads.facade';
import {
    createReportTemplate,
    deleteReportTemplate,
    getReportTemplate,
    listReportTemplates,
    reportTemplateNameExists,
    updateReportTemplate
} from './adapters/repositories/reportTemplateRepository';
import {createAttributeWindowRepo} from './application/services/analytics/attributeWindowRepo';
import AnalyticsComponent, {
    ATTRIBUTE_WINDOW_REPO
} from './application/services/component/AnalyticsComponent';
import FleetSummaryComponent from './application/services/component/FleetSummaryComponent';
import ReportComponent from './application/services/component/ReportComponent';
import ReportTemplateComponent, {
    type ReportTemplateDeps
} from './application/services/component/ReportTemplateComponent';
import {AfterHoursSectionService} from './application/services/report/afterHoursSection';
import {AlwaysOnRepo} from './application/services/report/alwaysOnRepo';
import {DashboardCarbonContext} from './application/services/report/dashboardCarbonContext';
import {DataQualityRepo} from './application/services/report/dataQualityRepo';
import {EnergyEngine} from './application/services/report/energyEngine';
import {EnergyEngineHelpers} from './application/services/report/energyEngineHelpers';
import {EnergyReportArtifacts} from './application/services/report/energyReportArtifacts';
import {EnergyReportCarbon} from './application/services/report/energyReportCarbon';
import {EnergyReportCost} from './application/services/report/energyReportCost';
import {EnergyReportDataBuilder} from './application/services/report/energyReportData';
import {EnergyReportFeedIn} from './application/services/report/energyReportFeedIn';
import {EnergyReportMeterBreakdown} from './application/services/report/energyReportMeterBreakdown';
import {EnergyReportRecommendations} from './application/services/report/energyReportRecommendations';
import {EnergyReportSummary} from './application/services/report/energyReportSummary';
import {EnergyReportTariffPoints} from './application/services/report/energyReportTariffPoints';
import {EnvironmentEngine} from './application/services/report/environmentEngine';
import {EnvironmentReportDataBuilder} from './application/services/report/environmentReportData';
import {HourlyProfileRepo} from './application/services/report/hourlyProfileRepo';
import {PdfArtifact} from './application/services/report/pdfArtifact';
import {PdfPerformance} from './application/services/report/pdfPerformance';
import {PdfRenderHost} from './application/services/report/pdfRenderHost';
import {ReportArtifactCleaner} from './application/services/report/reportArtifactCleanup';
import {ReportExportTask} from './application/services/report/reportExportTask';
import {ReportJobContextFactory} from './application/services/report/reportJobContext';
import {ReportJobService} from './application/services/report/reportJobService';
import {ScopeBreakdownRepo} from './application/services/report/scopeBreakdownRepo';
import {TimeShiftSuggester} from './application/services/report/suggestTimeShift';
import {REPORT_TEMPLATE_DEPS} from './application/types/reports.tokens';
import {ReportArtifactCleanup} from './application/workers/report/reportsArtifactCleanup.worker';
import {ReportsFacade} from './public/facade/reports.facade';

import type {Provider, Type} from '@nestjs/common';

/** The real repository functions plus the given job entrypoint. */
export function reportTemplateDeps(
    startJob: ReportTemplateDeps['startJob']
): ReportTemplateDeps {
    return {
        create: createReportTemplate,
        update: updateReportTemplate,
        remove: deleteReportTemplate,
        get: getReportTemplate,
        list: listReportTemplates,
        nameExists: reportTemplateNameExists,
        startJob
    };
}

const IMPORTS: Type[] = [
    AlertsNotificationsModule,
    IdentityAccessModule,
    EnergyModule,
    PlacesDashboardsModule
];

const PROVIDERS: Provider[] = [
    ReportsFacade,
    DevicesReportReadFacade,
    ReportArtifactCleanup,
    ReportArtifactCleaner,
    ReportJobService,
    ReportExportTask,
    DevicesEventsFacade,
    VirtualDevicesReadsFacade,
    EnergyEngine,
    EnergyEngineHelpers,
    EnergyReportArtifacts,
    EnergyReportDataBuilder,
    EnergyReportMeterBreakdown,
    EnergyReportSummary,
    AlwaysOnRepo,
    DataQualityRepo,
    ScopeBreakdownRepo,
    HourlyProfileRepo,
    TimeShiftSuggester,
    EnergyReportRecommendations,
    EnvironmentEngine,
    EnvironmentReportDataBuilder,
    PdfRenderHost,
    ReportComponent,
    ReportTemplateComponent,
    {provide: ATTRIBUTE_WINDOW_REPO, useFactory: createAttributeWindowRepo},
    AnalyticsComponent,
    FleetSummaryComponent,
    EnergyReportCarbon,
    EnergyReportCost,
    EnergyReportFeedIn,
    EnergyReportTariffPoints,
    ReportJobContextFactory,
    DashboardCarbonContext,
    PdfPerformance,
    PdfArtifact,
    {
        provide: REPORT_TEMPLATE_DEPS,
        useFactory: (jobs: ReportJobService): ReportTemplateDeps =>
            reportTemplateDeps(jobs.startReportJob.bind(jobs)),
        inject: [ReportJobService]
    },
    AfterHoursSectionService
];

/** Reports' door: provides and exports the facade class; runs the artifact cleanup worker; builds the report and report template RPC components. */
@Module({
    imports: IMPORTS,
    providers: PROVIDERS,
    exports: [
        ReportsFacade,
        AfterHoursSectionService,
        EnergyReportTariffPoints,
        DashboardCarbonContext
    ]
})
export class ReportsModule {}
