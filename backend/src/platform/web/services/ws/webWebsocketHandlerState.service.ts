import {Injectable} from '@nestjs/common';

import * as Observability from '../../../observability/Observability';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {getLogger} from '../../../shared/services/logging/logger';
import {AdmissionGate} from './webAdmissionGate.service';
import {
    WebsocketHandlerPartsFactory,
    type WebsocketTrafficMeter
} from './webWebsocketTraffic.service';

import type {
    HeartbeatOptions,
    WebSocketExt
} from '../../types/webWebsocketHandler.types';

/** What AbstractWebsocketHandlerService offers the socket handlers. */
export interface AbstractWebsocketHandlerServiceContract
    extends Pick<
        AbstractWebsocketHandlerService,
        | 'changeActiveConnections'
        | 'processHeartbeatClient'
        | 'recordMaxBuffered'
        | 'logServerStart'
        | 'exitOnBindError'
        | 'logWebsocketEvent'
        | 'meter'
        | 'admissionGate'
    > {}

/** The state every socket handler of the process shares: the ws-server logger and the live connection count per traffic. */
@Injectable()
export class AbstractWebsocketHandlerService
    implements AbstractWebsocketHandlerServiceContract
{
    private readonly logger = getLogger('ws-server');
    private readonly activeConnectionsByTraffic = new Map<string, number>();

    constructor(
        private readonly parts: WebsocketHandlerPartsFactory,
        public readonly recorder: ObservabilityRecorder
    ) {}

    /** The traffic meter of one handler. */
    public meter(traffic: string): WebsocketTrafficMeter {
        return this.parts.meter(traffic);
    }

    /** The upgrade admission gate of one handler. */
    public admissionGate(label: string): AdmissionGate {
        return this.parts.admissionGate(label);
    }

    public changeActiveConnections(traffic: string, delta: 1 | -1): void {
        const count = Math.max(
            0,
            (this.activeConnectionsByTraffic.get(traffic) ?? 0) + delta
        );
        this.activeConnectionsByTraffic.set(traffic, count);
        Observability.setLabeledGauge(
            'ws_active_connections',
            {traffic},
            count
        );
    }

    public recordMaxBuffered(maxBuf: number): void {
        Observability.setGauge('ws_max_buffered_kb', Math.round(maxBuf / 1024));
    }

    public logServerStart(port: number | string | undefined): void {
        this.logger.info(
            `starting a server on port ${port || '<default-port>'}`
        );
    }

    /**
     * Only a real bind failure is unrecoverable: it ends the process here.
     * Any other ws-server error is a runtime fault and is left to the
     * caller, which contains it instead of exiting the whole instance.
     */
    public exitOnBindError(err: Error, port: number | undefined): void {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'EADDRINUSE' || code === 'EACCES') {
            this.logger.fatal(
                'ws-server bind error on port %s: %s',
                port ?? '<default-port>',
                err instanceof Error ? err.message : String(err)
            );
            process.exit(1);
        }
    }

    public logWebsocketEvent(fields: Record<string, unknown>): void {
        if (this.logger.isDebugEnabled()) {
            this.logger.debug(JSON.stringify({event: 'websocket', ...fields}));
        }
    }

    public processHeartbeatClient(
        ws: WebSocketExt,
        options: HeartbeatOptions
    ): void {
        if ('readyState' in ws && ws.readyState !== ws.OPEN) return;
        try {
            if (ws.isAlive === false) {
                const missed = (ws.missedPongs ?? 0) + 1;
                ws.missedPongs = missed;
                const pending = ws.__rpcTransport?.pendingRpcCount ?? 0;
                const limit = options.missedPongsMax + (pending > 0 ? 1 : 0);
                if (missed < limit) {
                    if (pending > 0) {
                        this.logger.warn(
                            'Deferring close: %d pending RPCs (missed %d cycles)',
                            pending,
                            missed
                        );
                    }
                    ws.ping();
                    return;
                }
                this.logger.error(
                    'Closing socket bc of ping/pong timeout (missed %d cycles, %d pending RPCs)',
                    missed,
                    pending
                );
                ws.terminate();
                return;
            }
            ws.missedPongs = 0;
            ws.isAlive = false;
            ws.ping();
        } catch (err) {
            this.logger.warn(
                'Heartbeat skipped socket after ping/terminate failure: %s',
                err instanceof Error ? err.message : String(err)
            );
        }
    }
}
