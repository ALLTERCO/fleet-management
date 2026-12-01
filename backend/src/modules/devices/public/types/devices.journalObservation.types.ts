// The event-journal rows devices' EventDistributor hands up through its events
// port. ai-assistant's journal row types derive from these.

/** One device event to write to the event journal. */
export interface DeviceObservation {
    organizationId: string;
    deviceId: string;
    eventType: string;
    payload?: Record<string, unknown>;
    deduplicationKey?: string;
    userId?: string;
}

/** One inventory or group lifecycle event to write to the event journal. */
export interface ResourceObservation {
    organizationId: string;
    resourceKind: 'device' | 'group';
    resourceId: string;
    eventType: string;
    payload?: Record<string, unknown>;
    deduplicationKey?: string;
    userId?: string;
}
