/* eslint-disable no-undef */
import {tuning} from '@platform/config';
import {
    type DeviceCommandOutcome,
    incrementApplicationEvent,
    incrementLabeledCounter,
    recordDeviceCommand
} from '@platform/observability/Observability';
import RpcError from '@platform/rpc/types/RpcError';
import {ShellyDeviceEmitter} from '@platform/rpc/utils/TypedEventEmitter';
import {safeInterval} from '@platform/shared/services/faultGuard';
import {getLogger} from '@platform/shared/services/logging/logger';
import {parseDeviceFrame} from '@platform/shared/utils/escapeUnsafeText';

import type {DeviceSource} from '@contracts/deviceSource';
import type {
    ShellyMessageData,
    ShellyMessageIncoming,
    ShellyMessageUnsafe,
    ShellyResponseCallback
} from '@platform/rpc/types';

interface StoredMessage {
    req?: ShellyMessageData;
    resolve: (resp: ShellyMessageIncoming, req?: ShellyMessageData) => void;
    reject: (error: unknown) => void;
    // When true, re-emit the response as 'message' (UI relay path); default only resolves
    emitMessage?: boolean;
    startedTs: number;
    cleanup?: () => void;
}

export abstract class RpcTransport {
    private readonly transportLogger = getLogger();
    #shellyMessageMap = new Map<number, StoredMessage>();
    #uniqueID = 0;
    #destroyed = false;
    #intervalId: NodeJS.Timeout;
    protected _messageListeners: ShellyResponseCallback[] = [];
    protected _eventEmitter: ShellyDeviceEmitter;

    // Shown to callers as the device's `source`, so a rename here is public.
    public abstract readonly name: DeviceSource;
    // shellyID once known; lets slow-command timings name the device.
    public deviceLabel = '';

    constructor() {
        this._eventEmitter = new ShellyDeviceEmitter();
        this.#intervalId = safeInterval('rpc-stale-cleanup', 10 * 1000, () =>
            this.#clearOldMessages()
        );
        // Stale-RPC cleanup is housekeeping — don't pin the event loop.
        this.#intervalId.unref?.();
    }

    #clearOldMessages() {
        const now = Date.now();
        for (const [key, value] of this.#shellyMessageMap.entries()) {
            if (now > value.startedTs + tuning.rpc.rpcTimeoutMs) {
                value.cleanup?.();
                this.#recordCommand(value, 'timeout');
                value.reject(RpcError.Timeout());
                this.#shellyMessageMap.delete(key);
            }
        }
    }

    // Every settle (response, timeout, teardown) records timing here so none is dropped
    #recordCommand(entry: StoredMessage, outcome: DeviceCommandOutcome) {
        recordDeviceCommand({
            label: this.deviceLabel,
            method: entry.req?.method ?? 'unknown',
            ms: Date.now() - entry.startedTs,
            outcome
        });
    }

    // Method-not-found is an expected probe, not a real error.
    #responseOutcome(error: unknown): DeviceCommandOutcome {
        if (!error) return 'ok';
        return RpcError.isMethodNotFound(error) ? 'unsupported' : 'error';
    }

    // Transports may send async (HTTP); callers never await, replies arrive via parseMessage
    protected abstract _sendRPC(data: string): void | Promise<void>;

    public sendRPC(
        method: string,
        params: unknown = null,
        emitMessage = false,
        signal?: AbortSignal
    ) {
        // After close send() is a silent no-op and the sweeper is stopped, so a slot never settles
        if (this.#destroyed) {
            incrementLabeledCounter('device_rpc_rejected_total', {
                reason: 'transport-destroyed'
            });
            return Promise.reject(RpcError.Timeout());
        }
        if (signal?.aborted) {
            return Promise.reject(signal.reason ?? new Error('aborted'));
        }
        if (this.#shellyMessageMap.size >= tuning.rpc.maxPendingRpcs) {
            incrementLabeledCounter('device_rpc_rejected_total', {
                reason: 'cap-exceeded'
            });
            this.transportLogger.warn(
                'RPC queue full (%d pending), rejecting %s',
                this.#shellyMessageMap.size,
                method
            );
            return Promise.reject(RpcError.Timeout());
        }

        this.#uniqueID += 1;
        const id = this.#uniqueID;
        const message: ShellyMessageData = {
            jsonrpc: '2.0',
            id,
            src: 'FLEET_MANAGER',
            method,
            ...(params ? {params} : {})
        };
        const toSend = JSON.stringify(message);

        // Register the slot before send: a synchronous reply would otherwise be orphaned and hang
        const settled = new Promise<unknown>((resolve, reject) => {
            this.#registerPending(
                id,
                message,
                emitMessage,
                resolve,
                reject,
                signal
            );
        });
        try {
            this._sendRPC(toSend);
        } catch (err) {
            // Sync send failure: drop the slot just registered and fail fast, don't leak until sweep
            this.#failPending(id, err);
        }
        return settled;
    }

    #failPending(id: number, error: unknown): void {
        const handler = this.#shellyMessageMap.get(id);
        if (!handler) return;
        this.#shellyMessageMap.delete(id);
        handler.cleanup?.();
        handler.reject(error);
    }

    #registerPending(
        id: number,
        message: ShellyMessageData,
        emitMessage: boolean,
        resolve: (value: unknown) => void,
        reject: (error: unknown) => void,
        signal?: AbortSignal
    ): void {
        // signal aborts → drop pending slot + reject immediately.
        let abortListener: (() => void) | undefined;
        if (signal) {
            abortListener = () => {
                const handler = this.#shellyMessageMap.get(id);
                if (!handler) return;
                this.#shellyMessageMap.delete(id);
                handler.reject(signal.reason ?? new Error('aborted'));
            };
            signal.addEventListener('abort', abortListener, {once: true});
        }
        this.#shellyMessageMap.set(id, {
            req: message,
            resolve,
            reject,
            emitMessage,
            startedTs: Date.now(),
            cleanup: abortListener
                ? () => signal?.removeEventListener('abort', abortListener!)
                : undefined
        });
    }

    public sendUnsafe(message: ShellyMessageUnsafe) {
        this._sendRPC(JSON.stringify(message));
    }

    public parseMessage(packet: unknown): ShellyMessageIncoming | undefined {
        // NUL and lone surrogates would fail a shared DB batch, so escape at this one boundary
        const frame = parseDeviceFrame(
            typeof packet === 'string' ? packet : String(packet)
        );
        if (!frame.ok) {
            this.transportLogger.error(
                'transport failed to parse message as JSON'
            );
            this._eventEmitter.emit('parse_error', packet);
            return undefined;
        }
        if (frame.unsafeSrc) {
            incrementApplicationEvent('device_frame_bad_src');
            this._eventEmitter.emit('parse_error', packet);
            return undefined;
        }
        if (frame.sanitized) {
            incrementApplicationEvent('device_frame_sanitized');
        }
        const message = frame.value as ShellyMessageIncoming;
        // A frame can hold config, scripts or keys: log who and what, never the body.
        this.transportLogger.debug(
            'transport parseMessage src=%s method=%s id=%s',
            message.src,
            message.method,
            message.id
        );

        if (message.method === undefined) {
            if (message.id === undefined) {
                this.transportLogger.debug(
                    'Transport parseMessage NO id NO method'
                );
                this._eventEmitter.emit('parse_error', message);
                return undefined; // no method and no id
            }
        }

        // Only a response (no method) may settle a pending RPC, not a notification reusing the id
        const isResponse = message.method === undefined;
        const handler = isResponse
            ? this.#shellyMessageMap.get(message.id as number)
            : undefined;
        if (isResponse) {
            this.#shellyMessageMap.delete(message.id as number);
            // Drop orphan RPC responses (id present, no pending handler).
            if (message.id && !handler) {
                return;
            }
        }

        if (handler) {
            handler.cleanup?.();
            this.#recordCommand(handler, this.#responseOutcome(message.error));
            if (message.error) {
                handler.reject(message.error);
            } else {
                // Void replies carry no result; resolve undefined so the caller doesn't hang
                handler.resolve(message.result);
            }
        }
        // Notifications always emit; RPC responses only with emitMessage
        if (handler?.emitMessage !== false) {
            this._eventEmitter.emit('message', message, handler?.req);
        }
        return message;
    }

    public destroy() {
        this.#destroyed = true;
        const error = RpcError.Timeout();
        for (const handler of this.#shellyMessageMap.values()) {
            handler.cleanup?.();
            // Socket died mid-command and the caller sees a timeout, so record it as one
            this.#recordCommand(handler, 'timeout');
            handler.reject(error);
        }
        this.#shellyMessageMap.clear();
        clearInterval(this.#intervalId);
    }

    get pendingRpcCount() {
        return this.#shellyMessageMap.size;
    }

    get eventemitter() {
        return this._eventEmitter;
    }
}
