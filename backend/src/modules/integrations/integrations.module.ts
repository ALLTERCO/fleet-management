import {DeviceConnectionModule} from '@modules/device-connection/device-connection.module';
import {DevicesModule} from '@modules/devices/devices.module';
import {IdentityAccessModule} from '@modules/identity-access/identity-access.module';
import {PlacesDashboardsModule} from '@modules/places-dashboards/places-dashboards.module';
import {Module} from '@nestjs/common';

import {IntegrationsMobilePermission} from './api/permissions/integrationsMobile.permission';
import {IntegrationsIrLibraryRpc} from './api/rpc/integrationsIrLibrary.rpc';
import {IntegrationsMobileRpc} from './api/rpc/integrationsMobile.rpc';
import {IntegrationsPluginRpc} from './api/rpc/integrationsPlugin.rpc';
import {AlexaComponent} from './application/services/component/alexaComponent';
import {BmComponent} from './application/services/component/bmComponent';
import {IntegrationsIrLibraryService} from './application/services/irLibrary/integrationsIrLibrary.service';
import {IrCatalog} from './application/services/irLibrary/irCatalog';
import {IntegrationsMobileSyncService} from './application/services/mobile/integrationsMobileSync.service';
import {MobileHelpers} from './application/services/mobile/mobileHelpers';
import {FrontendHandler} from './application/services/plugins/frontendHandler';
import {IntegrationsPluginManagerService} from './application/services/plugins/integrationsPluginManager.service';
import {PluginEventPort} from './application/services/plugins/pluginEventPort';
import {PluginLoader} from './application/services/plugins/pluginLoader';
import {PluginMetadata} from './application/services/plugins/pluginMetadata';
import {PluginNotifier} from './application/services/plugins/pluginNotifier';
import {Workers} from './application/services/plugins/workers';
import {IntegrationsFacade} from './public/facade/integrations.facade';

export {
    IRLIBRARY_RPC,
    MOBILE_RPC,
    PLUGIN_RPC
} from './api/dto/integrationsRpc.dto';

/** Integrations' door: provides and exports the facade class; builds the IR catalog, the IR library, plugin manager and mobile RPC components, the mobile helpers, and the plugin workers, loader and notifier. */
@Module({
    imports: [
        DevicesModule,
        IdentityAccessModule,
        PlacesDashboardsModule,
        DeviceConnectionModule
    ],
    providers: [
        IntegrationsFacade,
        IrCatalog,
        IntegrationsIrLibraryService,
        IntegrationsIrLibraryRpc,
        IntegrationsPluginManagerService,
        IntegrationsPluginRpc,
        MobileHelpers,
        IntegrationsMobileSyncService,
        IntegrationsMobilePermission,
        IntegrationsMobileRpc,
        Workers,
        FrontendHandler,
        PluginLoader,
        PluginNotifier,
        PluginEventPort,
        PluginMetadata,
        BmComponent,
        AlexaComponent
    ],
    exports: [IntegrationsFacade, PluginEventPort]
})
export class IntegrationsModule {}
