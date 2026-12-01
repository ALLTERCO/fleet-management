// The web platform area's Nest module: what it provides and exports.
import {Module} from '@nestjs/common';

import {WebServer} from './index';
import {setProxyTrust} from './services/ports/proxyTrust.slot';
import {RateLimiterSlot} from './services/ports/rateLimit.slot';
import {RequestOriginSlot} from './services/ports/requestOrigin.slot';
import {setSocketSender} from './services/ports/socketSend.slot';
import {UploadAssetTokensSlot} from './services/ports/uploadAssetTokens.slot';
import {ProxyTrust} from './services/webProxyTrust.service';
import {
    RateLimiter,
    TokenBucketLimiterFactory
} from './services/webRateLimit.service';
import {RequestOrigin} from './services/webRequestOrigin.service';
import {SpaCsp} from './services/webSpaCsp.service';
import {UploadAssetTokens} from './services/webUploadAssetTokens.service';
import {ViteDevProxy} from './services/webViteDevProxy.service';
import {AbstractWebsocketHandlerService} from './services/ws/handlers/webAbstractWebsocketHandler.service';
import ClientWebsocketHandler from './services/ws/handlers/webClientWebsocketHandler.service';
import {ClientConnections} from './services/ws/webClientConnections.service';
import {ClientSubscriptionRegistry} from './services/ws/webClientSubscriptionRegistry.service';
import {ConnectionContextFactory} from './services/ws/webConnectionContextFactory.service';
import {KeyedSerialQueue} from './services/ws/webKeyedSerialQueue.service';
import MessageHandlerService from './services/ws/webMessageHandler.service';
import {PendingSubscriptionRestore} from './services/ws/webPendingSubscriptionRestore.service';
import {SocketSender} from './services/ws/webSafeSocketSend.service';
import {SessionPartsFactory} from './services/ws/webSessionPartsFactory.service';
import {SessionResumeRegistry} from './services/ws/webSessionResumeRegistry.service';
import {SessionSnapshotComposer} from './services/ws/webSessionSnapshotComposer.service';
import {SessionStreamRegistry} from './services/ws/webSessionStreamRegistry.service';
import {SessionStreamSender} from './services/ws/webSessionStreamSender.service';
import {SubscriberFilterRegistry} from './services/ws/webSubscriberFilter.service';
import WebsocketController, {
    WebsocketControllerService
} from './services/ws/webWebsocketController.service';
import {WebsocketHandlerPartsFactory} from './services/ws/webWebsocketTraffic.service';
import {WEBSOCKET_CONTROLLER_FACTORY, WebWs} from './services/ws/webWs.service';

import type {WebsocketControllerFactory} from './index';

/** The web area's ws classes; the client handler and the controller factory share the one MessageHandlerService. */
@Module({
    providers: [
        ClientConnections,
        ConnectionContextFactory,
        MessageHandlerService,
        AbstractWebsocketHandlerService,
        WebsocketHandlerPartsFactory,
        WebsocketControllerService,
        ClientWebsocketHandler,
        WebWs,
        SubscriberFilterRegistry,
        SessionPartsFactory,
        TokenBucketLimiterFactory,
        ClientSubscriptionRegistry,
        PendingSubscriptionRestore,
        SessionStreamSender,
        SessionStreamRegistry,
        SessionSnapshotComposer,
        KeyedSerialQueue,
        SessionResumeRegistry,
        SpaCsp,
        ViteDevProxy,
        WebServer,
        RateLimiter,
        ProxyTrust,
        RequestOrigin,
        UploadAssetTokens,
        SocketSender,
        {
            provide: 'SOCKET_SENDER_SLOT',
            useFactory: (sender: SocketSender) => {
                setSocketSender(sender);
            },
            inject: [SocketSender]
        },
        // The proxy trust reads through its slot too.
        {
            provide: 'PROXY_TRUST_SLOT',
            useFactory: (trust: ProxyTrust) => {
                setProxyTrust(trust);
            },
            inject: [ProxyTrust]
        },
        // The origin checks and the upload asset tokens read through their slots too.
        {
            provide: 'REQUEST_ORIGIN_SLOT',
            useFactory: (origin: RequestOrigin) => {
                RequestOriginSlot.setOrigin(origin);
            },
            inject: [RequestOrigin]
        },
        {
            provide: 'UPLOAD_ASSET_TOKENS_SLOT',
            useFactory: (tokens: UploadAssetTokens) => {
                UploadAssetTokensSlot.setTokens(tokens);
            },
            inject: [UploadAssetTokens]
        },
        // Plain function files read the limiter through the slot; Nest builds it before any boot step.
        {
            provide: 'RATE_LIMITER_SLOT',
            useFactory: (limiter: RateLimiter) => {
                RateLimiterSlot.set(limiter);
            },
            inject: [RateLimiter]
        },
        {
            provide: WEBSOCKET_CONTROLLER_FACTORY,
            inject: [WebsocketControllerService, ClientWebsocketHandler],
            useFactory:
                (
                    controllerService: WebsocketControllerService,
                    clientHandler: ClientWebsocketHandler
                ): WebsocketControllerFactory =>
                (server, shellyHandler, extraUpgradeHandlers) =>
                    new WebsocketController(
                        controllerService,
                        server,
                        shellyHandler,
                        clientHandler,
                        extraUpgradeHandlers
                    )
        }
    ],
    exports: [
        ClientConnections,
        RateLimiter,
        WebServer,
        WebWs,
        MessageHandlerService,
        AbstractWebsocketHandlerService,
        ClientSubscriptionRegistry,
        PendingSubscriptionRestore,
        SessionStreamRegistry,
        SessionSnapshotComposer
    ]
})
export class WebModule {}
