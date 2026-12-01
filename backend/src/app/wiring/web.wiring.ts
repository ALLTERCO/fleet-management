// The web server as the app runs it: platform/web plus the hooks the modules fill.
import * as path from 'node:path';

import {mcpCredentialAllowsClientSocket} from '../../modules/ai-assistant/application/utils/aiAssistantMcpGovernance.util';
import {getDevice} from '../../modules/devices/application/services/DeviceCollector';
import {removeAllForSender} from '../../modules/devices/application/services/EventDistributor';
import {connectAuthzSessionHooks} from '../../modules/identity-access/application/services/authz/invalidation';
import {getCachedTokenExpiryMs} from '../../modules/identity-access/application/services/user/cache';
import {UNAUTHORIZED_USER} from '../../modules/identity-access/application/services/user/identityAccessUnauthorizedUser.service';
import {getUserFromToken} from '../../modules/identity-access/application/services/user/tokenUser';
import {
    isLoggedIn,
    requireObsAuth,
    requiresAdmin,
    requiresPlatformAdmin,
    requiresServerHealth
} from '../../modules/identity-access/application/services/web/authMiddleware';
import {buildIntrospectionOptions} from '../../modules/identity-access/application/services/web/oidcAuth';
import {registerTemplateReview} from '../../modules/integrations/application/services/web/templateReview';
import * as Observability from '../../platform/observability/Observability';
import {isProviderSupport} from '../../platform/rpc/services/Commander';

export {WebServer} from '../../platform/web';
export {PendingSubscriptionRestore} from '../../platform/web/services/ws/webPendingSubscriptionRestore.service';
export {SessionSnapshotComposer} from '../../platform/web/services/ws/webSessionSnapshotComposer.service';

import type http from 'node:http';
import type express from 'express';
import type {AutomationSourceContext} from '../../modules/automation/application/services/nodeRed/automationSourceContext';
import type {NodeRedServiceDenylist} from '../../modules/automation/application/services/nodeRed/nodeRedServiceDenylist';
import type {NodeRedProxyRoutes} from '../../modules/automation/application/services/web/routes/nodeRedProxy';
import type {ShellyWebsocketHandlerFactory} from '../../modules/device-connection/application/services/web/ws/handlers/deviceConnectionShellyWebsocketHandlerFactory.service';
import type {DevicePermissions} from '../../modules/identity-access/application/services/web/devicePermissions';
import type {ScopedTokenAuth} from '../../modules/identity-access/application/services/web/scopedTokenAuth';
import type {DeviceGuiOrigin} from '../../modules/integrations/application/services/web/deviceGuiOrigin';
import type {WebHooks, WebServer} from '../../platform/web';
import type {WebWs} from '../../platform/web/services/ws/webWs.service';

/** Registers the device init stats of the handlers' factory; the web server calls it before listening. */
export function registerDeviceStats(
    handlers: ShellyWebsocketHandlerFactory
): void {
    // Register observability module for device init stats. Build-slow stats ride
    // along so the same panel shows the queue AND which devices built slowly.
    Observability.registerModule('deviceInit', {
        stats: () => ({
            ...handlers.getInitStats(),
            ...Observability.getSlowBuildStats()
        }),
        topology: {
            role: 'transform',
            cluster: 'ingest',
            zone: 'device_admission',
            upstreams: ['devices', 'waitingRoom'],
            downstreams: ['registry'],
            label: 'Init Queue',
            description: 'Device initialization slots',
            route: '/monitoring/device-ingest'
        }
    });
}

/**
 * Starts the web server; the device GUI revocation subscriber starts first, as before.
 * scopedTokenAuth is the rpc token auth step; the app boot gets it from the Nest app.
 * nodeRedProxy registers the Node-RED editor upgrade on each server; the app boot gets it from the Nest app.
 * nodeRedServiceDenylist checks raw device relays of the Node-RED service user; the app boot gets it from the Nest app.
 * automationSourceContext tags each rpc call with the Node-RED flow that made it; the app boot gets it from the Nest app.
 * deviceGuiOrigin serves the device GUI edge and its upgrades; the app boot gets it from the Nest app.
 * shellyHandlers builds each device socket handler; the app boot gets it from the Nest app.
 * devicePermissions checks each device relay; the app boot gets it from the Nest app.
 * webWs holds the web area's ws classes; the app boot gets it from the Nest app.
 * webServer holds the servers and request counters; the app boot gets it from the Nest app.
 * host is Nest's express app and http server; the request chain mounts on them and the caller listens.
 * mountRoutes mounts the app's route list; without it no routes are mounted.
 * mountAuth mounts the auth and token middleware before the routes; the app boot takes it from the route list.
 */
export function start(
    scopedTokenAuth: ScopedTokenAuth,
    nodeRedProxy: NodeRedProxyRoutes,
    nodeRedServiceDenylist: NodeRedServiceDenylist,
    automationSourceContext: AutomationSourceContext,
    deviceGuiOrigin: DeviceGuiOrigin,
    shellyHandlers: ShellyWebsocketHandlerFactory,
    devicePermissions: DevicePermissions,
    webWs: WebWs,
    webServer: WebServer,
    host: {app: express.Express; server: http.Server},
    mountRoutes: (app: express.Express) => void = () => {},
    mountAuth: (app: express.Express) => void = () => {}
): Promise<void> {
    const webHooks: Omit<
        WebHooks,
        'mountRoutes' | 'rpc' | 'onServer' | 'relay'
    > = {
        edge: deviceGuiOrigin.router,
        frontEnd: [
            (app, clientPath) =>
                registerTemplateReview(
                    app,
                    path.join(clientPath, '..', 'dist-review')
                )
        ],
        mountAuth,
        introspectionOptions: buildIntrospectionOptions,
        createDeviceHandler: () => shellyHandlers.create(),
        messageHandler: webWs.messageHandler,
        clientHandler: webWs.clientHandler,
        createWebsocketController: webWs.createWebsocketController,
        registerStats: () => registerDeviceStats(shellyHandlers),
        guards: {
            isLoggedIn,
            requiresAdmin,
            requiresPlatformAdmin,
            requiresServerHealth,
            requireObsAuth
        },
        extraUpgradeHandlers: [
            {
                matches: (request) =>
                    deviceGuiOrigin.isDeviceGuiUpgrade(request),
                handle: (request, socket, head) =>
                    deviceGuiOrigin.handleDeviceGuiUpgrade(
                        request,
                        socket,
                        head
                    )
            }
        ],
        sessionAuth: {
            userFromToken: getUserFromToken,
            tokenExpiryMs: getCachedTokenExpiryMs,
            allowsClientSocket: mcpCredentialAllowsClientSocket,
            isProviderSupport,
            releaseSender: removeAllForSender
        }
    };
    deviceGuiOrigin.startDeviceGuiRevocationSubscriber();
    // Authz changes reach every live session of this process.
    connectAuthzSessionHooks({
        invalidateTenant: (tenantId) =>
            webWs.connections.invalidateScope(tenantId),
        rebuildAllShapes: () => webWs.connections.rebuildAllShapes(),
        refreshUser: (userId) => webWs.connections.forceSenderRefresh(userId),
        disconnectUser: (userId, reason) =>
            webWs.connections.forceSenderDisconnect(userId, reason)
    });
    return webServer.attach(
        {
            ...webHooks,
            onServer: (server) =>
                nodeRedProxy.registerNodeRedUpgradeProxy(server),
            relay: {
                canExecuteOnDevice: (user, shellyID, socket) =>
                    devicePermissions.canExecuteOnDevice(
                        user,
                        shellyID,
                        socket
                    ),
                assertMayRelay: (user, call, allowed) =>
                    nodeRedServiceDenylist.assertNodeRedServiceMayRelay(
                        user,
                        call,
                        allowed
                    ),
                findDevice: getDevice,
                anonymousUser: UNAUTHORIZED_USER
            },
            rpc: {
                tokenAuth: scopedTokenAuth.middleware,
                anonymousUser: UNAUTHORIZED_USER,
                runForCaller: (req, run) =>
                    automationSourceContext.withAutomationSource(
                        automationSourceContext.automationSourceForCaller(req),
                        run
                    )
            },
            mountRoutes
        },
        host
    );
}

/** Stops the servers; the app boot stops the device GUI pieces first. */
export async function stop(
    webServer: WebServer,
    timeoutMs = 10_000
): Promise<void> {
    await webServer.stop(timeoutMs);
}
