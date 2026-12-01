// What web start() needs from the ws area, taken from the web module in one place.
import {Inject, Injectable} from '@nestjs/common';

import ClientWebsocketHandler from './handlers/webClientWebsocketHandler.service';
import {ClientConnections} from './webClientConnections.service';
import MessageHandlerService from './webMessageHandler.service';

import type {WebsocketControllerFactory} from '../../index';

/** Token of the function that builds a WebsocketController for one listening server. */
export const WEBSOCKET_CONTROLLER_FACTORY = 'WEBSOCKET_CONTROLLER_FACTORY';

/** What WebWs offers its takers. */
export interface WebWsContract
    extends Pick<
        WebWs,
        | 'messageHandler'
        | 'clientHandler'
        | 'connections'
        | 'createWebsocketController'
    > {}

/** The one message handler, the client socket handler and the controller factory of the web area. */
@Injectable()
export class WebWs implements WebWsContract {
    public constructor(
        public readonly messageHandler: MessageHandlerService,
        public readonly clientHandler: ClientWebsocketHandler,
        public readonly connections: ClientConnections,
        @Inject(WEBSOCKET_CONTROLLER_FACTORY)
        public readonly createWebsocketController: WebsocketControllerFactory
    ) {}
}
