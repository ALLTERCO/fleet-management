/**
 * motion_detected — state-based clear; opt-in timer via config.clearTimeoutSec.
 *
 * Schema source of truth: CLEAR_TIMEOUT_CONFIG_SCHEMA in
 * backend/src/types/api/alert.ts.
 */

import {makeSensorAlarmEvaluator} from './sensorAlarmEvaluator';
import {readBoolean} from './shared';

import type {Signal} from '../signals';

/** Seconds before timer-based auto-resolve, or null to rely on device. */
export function motionClearTimeoutSec(
    config: Record<string, unknown>
): number | null {
    const v = config.clearTimeoutSec;
    return typeof v === 'number' && v > 0 ? v : null;
}

function signalHasMotion(signal: Signal): string | null {
    // BLU: signals.ts emits {motion: value} for a Motion sensor.
    if (readBoolean(signal.status, 'motion') === true) return 'motion';
    if (readBoolean(signal.status, 'presence') === true) return 'presence';
    if (readBoolean(signal.status, 'occupancy') === true) return 'occupancy';
    // Native: any top-level status component with .motion === true.
    for (const [key, component] of Object.entries(signal.status)) {
        if (!component || typeof component !== 'object') continue;
        if (nativeMotionState(key, component) === true) return key;
    }
    return null;
}

function signalMotionClear(signal: Signal): boolean {
    let sawField = false;
    for (const field of ['motion', 'presence', 'occupancy']) {
        const state = readBoolean(signal.status, field);
        if (state === true) return false;
        if (state === false) sawField = true;
    }
    for (const [key, component] of Object.entries(signal.status)) {
        if (!component || typeof component !== 'object') continue;
        const v = nativeMotionState(key, component);
        if (v === null) continue;
        sawField = true;
        if (v === true) return false;
    }
    return sawField;
}

function nativeMotionState(key: string, component: object): boolean | null {
    const field = /^(presencezone|occupancy):\d+$/.test(key)
        ? 'value'
        : 'motion';
    return readBoolean(component, field);
}

export const motionDetectedEvaluator = makeSensorAlarmEvaluator({
    kind: 'motion_detected',
    detect: signalHasMotion,
    isClear: signalMotionClear,
    title: (signal) => `${signal.displayName} motion detected`,
    message: (signal, channel) =>
        `Motion detected on ${signal.displayName}${channel !== 'motion' ? ` channel ${channel}` : ''}.`
});
