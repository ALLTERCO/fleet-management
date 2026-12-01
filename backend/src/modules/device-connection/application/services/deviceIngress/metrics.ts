import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';

import type {
    DeviceIngressConnectionResult,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import type {DeviceIngressMetricLabels} from '../../types/deviceIngress/deviceConnectionMetrics.types';

export function recordConnectionMetric(
    input: {
        result: DeviceIngressConnectionResult;
        labels: DeviceIngressMetricLabels;
    },
    recorder: ObservabilityRecorder
): void {
    recorder.incrementLabeledCounter('device_ingress_connections_total', {
        result: input.result,
        security_model: input.labels.securityModel,
        transport: input.labels.transport,
        risk_level: input.labels.riskLevel
    });
}

export function recordRejectionMetric(
    input: {
        reason: string;
        severity: string;
        transport: DeviceIngressTransport;
    },
    recorder: ObservabilityRecorder
): void {
    recorder.incrementLabeledCounter('device_ingress_rejections_total', {
        reason: input.reason,
        severity: input.severity,
        transport: input.transport
    });
}

export function recordTokenRotationMetric(
    outcome: string,
    recorder: ObservabilityRecorder
): void {
    recorder.incrementLabeledCounter('device_ingress_token_rotations_total', {
        outcome
    });
}

export function recordCertificateBindingMetric(
    outcome: string,
    recorder: ObservabilityRecorder
): void {
    recorder.incrementLabeledCounter(
        'device_ingress_certificate_bindings_total',
        {outcome}
    );
}

export function recordRotationJobMetric(
    state: string,
    recorder: ObservabilityRecorder
): void {
    recorder.incrementLabeledCounter('device_ingress_rotation_jobs_total', {
        state
    });
}

export function recordProvisioningSessionMetric(
    input: {
        outcome: string;
        profile: string;
    },
    recorder: ObservabilityRecorder
): void {
    recorder.incrementLabeledCounter(
        'device_ingress_provisioning_sessions_total',
        {outcome: input.outcome, profile: input.profile}
    );
}

export function recordHandshakeDuration(
    ms: number,
    recorder: ObservabilityRecorder
): void {
    recorder.recordRpcTiming('device_ingress_handshake', ms);
    recorder.setGauge(CONN_METRIC.deviceIngressHandshakeDurationMs, ms);
}

export function recordMessageRateLimited(
    recorder: ObservabilityRecorder
): void {
    recorder.incrementCounter(CONN_METRIC.deviceIngressMessageRateLimitedTotal);
}

export function setLiveConnections(
    input: {
        labels: DeviceIngressMetricLabels;
        count: number;
    },
    recorder: ObservabilityRecorder
): void {
    recorder.setLabeledGauge(
        'device_ingress_live_connections',
        {
            security_model: input.labels.securityModel,
            transport: input.labels.transport,
            risk_level: input.labels.riskLevel
        },
        input.count
    );
}

export function setWaitingRoomOpenCount(
    count: number,
    recorder: ObservabilityRecorder
): void {
    recorder.setGauge(CONN_METRIC.deviceIngressWaitingRoomOpen, count);
}
