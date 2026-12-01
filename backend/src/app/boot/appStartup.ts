// The boot work that follows the Nest context: wiring, components, plugins, workers and the web server.

import {Injectable} from '@nestjs/common';
import {HttpAdapterHost} from '@nestjs/core';

import {DeploymentChecks} from '../../modules/identity-access/application/services/identity/deploymentChecks';
import {FileTransfer} from '../../modules/places-dashboards/application/services/uploads/fileTransfer';
import {GrafanaSetup} from '../../platform/config/grafana';
import * as Observability from '../../platform/observability/Observability';
import {BootPhase} from '../../platform/shared/services/lifecycle/bootPhase';
import {getLogger} from '../../platform/shared/services/logging/logger';
import {
    AutomationSourceContext,
    NodeRedProxyRoutes,
    NodeRedServiceDenylist
} from '../wiring/automation.wiring';
import {
    bootstrapFs,
    configRc,
    mdnsEnabled,
    requireAllPlugins,
    tuning
} from '../wiring/config.wiring';
import {
    Mdns,
    ShellyWebsocketHandlerFactory
} from '../wiring/deviceConnection.wiring';
import {DeviceLoadReconcileWorker} from '../wiring/devicesWorkers.wiring';
import {wireFirmwareModule} from '../wiring/firmware.wiring';
import {
    DevicePermissions,
    ScopedTokenAuth,
    User,
    ZitadelService
} from '../wiring/identityAccess.wiring';
import {DeviceGuiOrigin, PluginLoader} from '../wiring/integrations.wiring';
import {BackupComponent} from '../wiring/organizationLifecycle.wiring';
import {OrganizationNamesBootstrap} from '../wiring/organizationPorts.wiring';
import {rpcComponentFrom} from '../wiring/rpcComponents.wiring';
import {Registry, wireRpcCore} from '../wiring/rpcCore.wiring';
import {start as startWeb, WebServer} from '../wiring/web.wiring';
import {WebWs} from '../wiring/webPlatform.wiring';
import {WebRoutes} from '../wiring/webRoutes.wiring';
import {ModuleLookup} from './appLookup';
import {BackgroundWorkers} from './backgroundWorkers';
import {BootGuard} from './bootGuard';
import {RpcRegistration} from './rpcRegistration';
import {SessionSnapshotRestore} from './sessionSnapshotRestore';

import type {OnApplicationBootstrap} from '@nestjs/common';

/**
 * Everything boot did after the Nest context stood: the Zitadel check, the
 * rpc and firmware wiring, the component registration, the plugins, the
 * workers and the web server. It runs in the root module's
 * `onApplicationBootstrap`, which is after every other module's, so the work
 * those modules queued for boot complete is registered before it completes.
 */
@Injectable()
export class AppStartup implements OnApplicationBootstrap {
    private readonly logger = getLogger();

    public constructor(
        private readonly app: ModuleLookup,
        private readonly httpAdapterHost: HttpAdapterHost,
        private readonly rpcRegistration: RpcRegistration,
        private readonly backgroundWorkers: BackgroundWorkers,
        private readonly sessionSnapshotRestore: SessionSnapshotRestore
    ) {}

    public async onApplicationBootstrap(): Promise<void> {
        const {app} = this;
        // The service is built by Nest now, so the SaaS management-API check runs once the context stands.
        app.get(DeploymentChecks).assertSaasZitadelManagementApiConfigured(
            app.get(ZitadelService)
        );
        wireRpcCore(app);
        const _firmware = wireFirmwareModule(app, app.get(FileTransfer));
        await app.get(OrganizationNamesBootstrap).bootstrapOrgNames();
        await bootstrapFs();
        await app.get(GrafanaSetup).setup(configRc);
        this.rpcRegistration.registerDefaultComponents(
            rpcComponentFrom(app),
            app.get(BackupComponent)
        );
        await this.registerDevComponentsAndPlugins();
        // UserComponent is registered now → getJwtToken() reflects live config.
        app.get(User).assertJwtSecretConfigured();
        this.enableObservabilityAndMdns();
        await this.backgroundWorkers.start();
        // Module work registered for boot complete starts after AlertEngine.start().
        await app.get(BootPhase).complete();
        await this.sessionSnapshotRestore.restore();
        await this.startWeb();
        app.get(DeviceLoadReconcileWorker).start();

        app.get(BootGuard).bootCompleted();
        console.timeEnd('boot');
    }

    // A web server that failed to start must fail boot, not leave a process
    // that runs without serving.
    private startWeb(): Promise<void> {
        const {app} = this;
        const webRoutes = app.get(WebRoutes);
        const {httpAdapter} = this.httpAdapterHost;
        return startWeb(
            app.get(ScopedTokenAuth),
            app.get(NodeRedProxyRoutes),
            app.get(NodeRedServiceDenylist),
            app.get(AutomationSourceContext),
            app.get(DeviceGuiOrigin),
            app.get(ShellyWebsocketHandlerFactory),
            app.get(DevicePermissions),
            app.get(WebWs),
            app.get(WebServer),
            {
                app: httpAdapter.getInstance(),
                server: httpAdapter.getHttpServer()
            },
            (expressApp) => webRoutes.mount(expressApp),
            (expressApp) => webRoutes.mountAuth(expressApp)
        );
    }

    private async registerDevComponentsAndPlugins(): Promise<void> {
        this.rpcRegistration.registerDevComponents();
        await this.setupPlugins();
        // Pre-warm registry caches (actions, dashboards, menu items) so the
        // first client request is a cache hit — no DB query latency.
        await this.app.get(Registry).warmCache();
    }

    private enableObservabilityAndMdns(): void {
        // Light tier is always-on baseline: cheap module gauges + system vitals.
        // FM_OBSERVABILITY=true escalates to FM_OBSERVABILITY_LEVEL (default Medium).
        Observability.setLevel(
            configRc.observability ? tuning.observability.bootLevel : 1
        );
        if (mdnsEnabled()) this.app.get(Mdns).start();
    }

    private async setupPlugins(): Promise<void> {
        let result: Awaited<ReturnType<PluginLoader['setup']>>;
        try {
            result = await this.app.get(PluginLoader).setup();
        } catch (error) {
            this.logger.error('Plugin setup aborted before any plugin loaded', {
                err: error
            });
            if (requireAllPlugins()) throw error;
            return;
        }
        if (result.failed.length > 0) {
            this.logger.error(
                'Plugin setup: %d loaded, %d failed (%s)',
                result.loaded.length,
                result.failed.length,
                result.failed.map((f) => `${f.name}: ${f.error}`).join('; ')
            );
            if (requireAllPlugins()) {
                throw new Error(
                    `FM_REQUIRE_ALL_PLUGINS=true and ${result.failed.length} plugin(s) failed`
                );
            }
        } else {
            this.logger.info('Plugin setup: %d loaded', result.loaded.length);
        }
    }
}
