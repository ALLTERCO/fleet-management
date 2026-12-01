import {Injectable} from '@nestjs/common';
import {
    getLevel,
    incrementLabeledCounter
} from '@platform/observability/Observability';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {liveGauge} from '@platform/observability/services/processMetrics';
import {registry} from '@platform/observability/services/registry';
import {getLogger} from '@platform/shared/services/logging/logger';
import {sanitizeErrorMessageForPersistence} from '@platform/shared/utils/sanitizeErrorMessage';

import {
    deviceGuiTraceId,
    safeText
} from '../../utils/integrationsDeviceGuiDiagnostics.util';

import type {DeviceGuiOutcome} from '../../types/integrationsDeviceGui.types';

type DeviceGuiStage =
    | 'launch'
    | 'attestation'
    | 'session'
    | 'http'
    | 'websocket';

type DeviceGuiLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

interface DeviceGuiDiagnosticEvent {
    stage: DeviceGuiStage;
    outcome: DeviceGuiOutcome;
    level?: DeviceGuiLogLevel;
    sessionId?: string;
    traceId?: string;
    deviceId?: number;
    externalId?: string;
    targetIp?: string;
    method?: string;
    path?: string;
    status?: number;
    durationMs?: number;
    browserToDeviceBytes?: number;
    deviceToBrowserBytes?: number;
    error?: unknown;
}

export function deviceGuiNetworkOutcome(error: unknown): DeviceGuiOutcome {
    const code =
        error && typeof error === 'object' && 'code' in error
            ? String(error.code)
            : '';
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    if (code === 'ECONNREFUSED') return 'connection_refused';
    if (code === 'ECONNRESET' || code === 'EPIPE') return 'connection_reset';
    if (code === 'ETIMEDOUT' || message.includes('timed out')) return 'timeout';
    return 'upstream_error';
}

export function recordDeviceGuiBytes(input: {
    transport: 'http' | 'websocket';
    direction: 'browser_to_device' | 'device_to_browser';
    bytes: number;
}): void {
    if (getLevel() < 2) return;
    if (!Number.isSafeInteger(input.bytes) || input.bytes <= 0) return;
    incrementLabeledCounter(
        'device_gui_bytes_total',
        {
            transport: input.transport,
            direction: input.direction
        },
        input.bytes
    );
}

export function recordDeviceGuiHttpResponse(status: number): void {
    const statusClass =
        Number.isInteger(status) && status >= 100 && status <= 599
            ? `${Math.floor(status / 100)}xx`
            : 'unknown';
    incrementLabeledCounter('device_gui_http_responses_total', {
        status: statusClass
    });
}

export function recordDeviceGuiWebSocketCompression(
    offered: boolean,
    negotiated: boolean
): void {
    incrementLabeledCounter('device_gui_websocket_compression_total', {
        offered: offered ? 'yes' : 'no',
        negotiated: negotiated ? 'yes' : 'no'
    });
}

/** What device GUI diagnostics offer: the event record and the active WebSocket gauge. */
interface DeviceGuiDiagnosticsContract {
    recordDeviceGuiEvent(event: DeviceGuiDiagnosticEvent): void;
    setDeviceGuiActiveWebSockets(count: number): void;
}

@Injectable()
export class DeviceGuiDiagnostics implements DeviceGuiDiagnosticsContract {
    private readonly logger = getLogger('device-gui');

    private activeWebSockets = 0;

    constructor(private readonly observabilityRecorder: ObservabilityRecorder) {
        registry.removeSingleMetric('fm_device_gui_active_websockets');
        liveGauge(
            'fm_device_gui_active_websockets',
            'Current Device GUI WebSocket connections',
            () => this.activeWebSockets
        );
    }

    recordDeviceGuiEvent(event: DeviceGuiDiagnosticEvent): void {
        this.observabilityRecorder.incrementLabeledCounter(
            'device_gui_events_total',
            {
                stage: event.stage,
                outcome: event.outcome
            }
        );
        if (event.durationMs !== undefined) {
            this.observabilityRecorder.incrementLabeledCounter(
                'device_gui_duration_ms_total',
                {stage: event.stage, outcome: event.outcome},
                Math.max(0, event.durationMs)
            );
            this.observabilityRecorder.incrementLabeledCounter(
                'device_gui_duration_samples_total',
                {stage: event.stage, outcome: event.outcome}
            );
        }
        if (event.level === 'silent') return;

        const error =
            event.error instanceof Error
                ? sanitizeErrorMessageForPersistence(event.error.message, 240)
                : undefined;
        const detail = {
            event: 'device_gui',
            stage: event.stage,
            outcome: event.outcome,
            trace: event.traceId ?? deviceGuiTraceId(event.sessionId),
            deviceId: event.deviceId,
            externalId: event.externalId
                ? safeText(event.externalId, 96)
                : undefined,
            targetIp: event.targetIp,
            method: event.method,
            path: event.path
                ? safeText(event.path.split('?')[0] ?? '/', 160)
                : undefined,
            status: event.status,
            durationMs:
                event.durationMs === undefined
                    ? undefined
                    : Math.round(event.durationMs),
            browserToDeviceBytes: event.browserToDeviceBytes,
            deviceToBrowserBytes: event.deviceToBrowserBytes,
            error
        };
        const line = JSON.stringify(detail);
        const level = event.level ?? 'info';
        if (level === 'error') this.logger.error(line);
        else if (level === 'warn') this.logger.warn(line);
        else if (level === 'debug') this.logger.debug(line);
        else this.logger.info(line);
    }

    setDeviceGuiActiveWebSockets(count: number): void {
        this.activeWebSockets = Math.max(0, count);
    }
}
