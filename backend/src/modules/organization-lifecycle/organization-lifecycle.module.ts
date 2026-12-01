import {AuditFacadeModule} from '@modules/audit/public/auditFacade.module';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '@modules/devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {OrganizationModule} from '@modules/organization/organization.module';
import {PlacesDashboardsPathsFacade} from '@modules/places-dashboards/public/facade/placesDashboards.paths.facade';
import {Module} from '@nestjs/common';
import {RedisModule} from '@platform/redis/redis.module';
import {RegistryModule} from '@platform/rpc/rpc-core.module';

import {BackupArchive} from './application/services/backup/backupArchive';
import {BackupComponent} from './application/services/component/backupComponent';
import {OrganizationExport} from './application/services/organizationExport';
import {OrganizationExportBackups} from './application/services/organizationExportBackups';
import {OrganizationExportWorker} from './application/services/organizationExportJobs';
import {OrganizationLifecycleDeletionNullPortsService} from './application/services/organizationLifecycleDeletionNullPorts.service';
import {OrganizationDeletionRequests} from './application/services/organizationLifecycleRequests';
import {JobWorker} from './application/workers/backup/jobWorker';
import {OrganizationDeletionWorker} from './application/workers/organizationDeletionWorker';
import {OrganizationLifecycleFacade} from './public/facade/organizationLifecycle.facade';

export {setOrganizationLifecycleBackupFailureAlerts} from './application/services/ports/backupFailureAlerts.slot';
export {OrganizationLifecycleBackupFailureAlerts} from './public/ports/organizationLifecycle.backupFailureAlerts.port';

/** Organization-lifecycle's door: provides and exports the facade class, the deletion requests the app's lifecycle requests adapter takes, the deletion worker app's boot steps take and the backup component app's boot steps and RPC registration take; also provides the backup job and export workers app starts and stops, the backup archive reader and the export builders they take. */
@Module({
    imports: [
        RedisModule,
        AuditFacadeModule,
        IdentityAccessModule,
        OrganizationModule,
        RegistryModule
    ],
    providers: [
        DevicesEventsFacade,
        DevicesReadsFacade,
        DevicesRegistryFacade,
        PlacesDashboardsPathsFacade,
        OrganizationLifecycleDeletionNullPortsService,
        OrganizationLifecycleFacade,
        OrganizationDeletionRequests,
        OrganizationDeletionWorker,
        OrganizationExportWorker,
        OrganizationExport,
        OrganizationExportBackups,
        BackupArchive,
        BackupComponent,
        JobWorker
    ],
    exports: [
        OrganizationLifecycleFacade,
        OrganizationDeletionRequests,
        OrganizationDeletionWorker,
        BackupComponent
    ]
})
export class OrganizationLifecycleModule {}
