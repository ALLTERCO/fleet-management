// Consumer loop that drains SessionEventStream to the WS socket.
// On start: replays this consumer's PEL (entries delivered before the
// last disconnect that we didn't ack), then enters the live `>` loop.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../../config';
import {ObservabilityRecorder} from '../../../observability/services/observabilityRecorder.service';
import {
    recoverMissingGroup,
    type StreamEntry
} from '../../../redis/RedisStream';
import {sleep} from '../../../shared/services/sleep';
import {ClientConnections} from './webClientConnections.service';
import {ClientSubscriptionRegistry} from './webClientSubscriptionRegistry.service';
import {
    isSocketNotOpenError,
    waitForSocketOpen
} from './webSafeSocketSend.service';
import {
    type PelReplay,
    pushResyncRequired,
    type SenderRun,
    SessionStreamDelivery
} from './webSessionStreamDelivery.service';

import type {WebSocket} from 'ws';
import type {ConsumerLoopHandle} from '../../../redis/services/redisStreamConsumerLoop.service';
import type {SessionEventStream} from './webSessionEventStream.service';

export interface SessionStreamSenderOptions {
    socket: WebSocket;
    stream: SessionEventStream;
    lastSeenStreamId?: string;
}

/** What SessionStreamSender offers its takers. */
export interface SessionStreamSenderContract
    extends Pick<SessionStreamSender, 'startSessionSender'> {}

@Injectable()
export class SessionStreamSender
    extends SessionStreamDelivery
    implements SessionStreamSenderContract
{
    constructor(
        subscriptions: ClientSubscriptionRegistry,
        connections: ClientConnections,
        private readonly recorder: ObservabilityRecorder
    ) {
        super(subscriptions, connections);
    }

    startSessionSender(opts: SessionStreamSenderOptions): ConsumerLoopHandle {
        const {socket, stream, lastSeenStreamId} = opts;
        const run: SenderRun = {
            socket,
            stream,
            lastSeenStreamId,
            inner: stream.stream,
            group: stream.group,
            consumer: stream.consumer,
            stopped: false,
            lastTtlTouchMs: 0,
            ttlRefreshMs: 0
        };
        const done = this.runSender(run);

        return {
            stop() {
                run.stopped = true;
            },
            done
        };
    }

    private async runSender(run: SenderRun): Promise<void> {
        const opened = await waitForSocketOpen(
            run.socket,
            tuning.ws.socketOpenTimeoutMs,
            tuning.ws.socketOpenPollMs
        );
        if (!opened) {
            this.logger.debug(
                'session sender exiting \u{2014} socket never reached OPEN'
            );
            return;
        }

        // Sliding TTL: refresh while connected so an idle-but-open session
        // never expires under us. Derived from the TTL; no extra config key.
        run.ttlRefreshMs = Math.max(
            1000,
            Math.floor(tuning.ws.streamTtlMs / 3)
        );

        const replay: PelReplay = {
            resumeFrom: run.lastSeenStreamId,
            gapIds: [],
            resyncNeeded: false
        };
        await this.replayPending(run, replay);
        await this.ackLostPayloads(run, replay);
        await this.replayRange(run, replay);
        await this.runLiveLoop(run);
    }

    // Refresh the stream TTL when it is due.
    private async touchWhenDue(run: SenderRun): Promise<void> {
        if (Date.now() - run.lastTtlTouchMs >= run.ttlRefreshMs) {
            run.lastTtlTouchMs = Date.now();
            await run.stream.touch();
        }
    }

    // PEL replay: redeliver our own un-acked entries from a prior session.
    private async replayPending(
        run: SenderRun,
        replay: PelReplay
    ): Promise<void> {
        try {
            let cursor = '0';
            while (!run.stopped && run.socket.readyState === 1 /* OPEN */) {
                // Same pause rule as the live loop, so replay never floods the send buffer.
                if (
                    (run.socket.bufferedAmount ?? 0) >
                    tuning.ws.senderPauseBytes
                ) {
                    await this.touchWhenDue(run);
                    await sleep(50);
                    continue;
                }
                const page = await run.inner.readPending(
                    run.group,
                    run.consumer,
                    tuning.ws.streamBatchSize,
                    cursor
                );
                await this.sendPendingPage(run, replay, page);
                if (page.done) break;
                cursor = page.nextId;
            }
        } catch (err) {
            // A failed walk may have skipped pending entries the client never saw.
            if (!isSocketNotOpenError(err)) replay.resyncNeeded = true;
            this.logReplayFailure('PEL replay', err);
        }
    }

    private async ackLostPayloads(
        run: SenderRun,
        replay: PelReplay
    ): Promise<void> {
        const {socket, inner, group} = run;
        try {
            if (replay.resyncNeeded && socket.readyState === 1 /* OPEN */) {
                pushResyncRequired(socket);
            }
            // Ack lost payloads only once the client was told, never as a silent skip.
            if (
                replay.gapIds.length > 0 &&
                socket.readyState === 1 /* OPEN */
            ) {
                await inner.ack(group, replay.gapIds);
            }
        } catch (err) {
            this.logReplayFailure('PEL gap ack', err);
        }
    }

    private async replayRange(
        run: SenderRun,
        replay: PelReplay
    ): Promise<void> {
        if (!replay.resumeFrom) return;
        try {
            replay.resumeFrom = await this.replayRangeAfter(
                run.socket,
                run.inner,
                run.group,
                replay.resumeFrom
            );
        } catch (err) {
            this.logReplayFailure('range replay', err);
        }
    }

    // Live loop: new entries only. Skip reads when socket isn't OPEN so
    // we don't strand entries in PEL during a transient close.
    // Edge-tracked so a client stuck in backpressure is counted once, not
    // every 50ms tick.
    private async runLiveLoop(run: SenderRun): Promise<void> {
        let wasBackpressured = false;
        while (!run.stopped) {
            if (run.socket.readyState !== 1 /* OPEN */) {
                await sleep(50);
                continue;
            }
            await this.touchWhenDue(run);
            const buffered = run.socket.bufferedAmount ?? 0;
            if (buffered > tuning.ws.senderPauseBytes) {
                if (!wasBackpressured) {
                    wasBackpressured = true;
                    this.recorder.recordBackpressure({
                        clientId: run.consumer,
                        bufferedBytes: buffered,
                        action: 'paused'
                    });
                }
                await sleep(50);
                continue;
            }
            wasBackpressured = false;
            const entries = await this.readLiveBatch(run);
            if (!entries) continue;
            if (entries.length === 0) {
                // Yield: real Redis blocks per BLOCK ms; in-process fakes
                // return immediately so we'd hot-spin without this.
                await sleep(10);
                continue;
            }
            await this.sendLiveBatch(run, entries);
        }
    }

    // The next live batch, or undefined when the read failed (already handled).
    private async readLiveBatch(
        run: SenderRun
    ): Promise<StreamEntry[] | undefined> {
        try {
            return await run.inner.readGroup({
                group: run.group,
                consumer: run.consumer,
                count: tuning.ws.streamBatchSize,
                blockMs: tuning.ws.streamBlockMs
            });
        } catch (err) {
            // Stream expired/evicted while connected: recreate the group so
            // live events keep flowing, AND tell the client to resync the
            // state it may have missed (the recreated group reads from the
            // live tail, so gap entries are gone). Same resume contract as a
            // reconnect that detects stream_expired.
            const healed = await recoverMissingGroup(err, {
                source: 'ws-session',
                recreate: async () => {
                    await run.stream.ensureGroup();
                    await run.stream.touch();
                }
            });
            if (healed) {
                pushResyncRequired(run.socket);
                return undefined;
            }
            this.logger.warn('readGroup failed', {err});
            await sleep(1000);
            return undefined;
        }
    }

    private async sendLiveBatch(
        run: SenderRun,
        entries: StreamEntry[]
    ): Promise<void> {
        try {
            await this.sendBatchAndAck(
                run.socket,
                run.inner,
                run.group,
                entries
            );
        } catch (err) {
            if (isSocketNotOpenError(err)) {
                // socket closing: leave the rest in PEL for next session.
                this.logger.debug('live loop stopped: socket closed');
                await sleep(100);
                return;
            }
            // Non-socket fault: surface it; entries stay in PEL for retry.
            this.logger.warn('live loop send failed', {err});
            this.recorder.incrementCounter('ws_live_loop_send_errors');
            await sleep(1000);
        }
    }
}
