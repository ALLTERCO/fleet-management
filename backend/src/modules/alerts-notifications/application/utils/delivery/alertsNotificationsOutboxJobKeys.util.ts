/**
 * Deterministic graphile job keys of the delivery outbox timers.
 */

/** Deterministic job key — same rule+fingerprint always maps to the same row. */
export function motionClearJobKey(ruleId: number, fingerprint: string): string {
    return `motion_clear:${ruleId}:${fingerprint}`;
}

export function offlineFireJobKey(ruleId: number, deviceId: number): string {
    return `device_offline_fire:${ruleId}:${deviceId}`;
}

// Per (rule, device, component.field) so each relay holds independently.
export function stateHoldJobKey(
    ruleId: number,
    deviceId: number,
    component: string,
    field: string
): string {
    return `entity_state_hold:${ruleId}:${deviceId}:${component}.${field}`;
}
