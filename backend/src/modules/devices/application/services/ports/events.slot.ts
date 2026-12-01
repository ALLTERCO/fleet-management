// The slot behind devices' events port; app wiring fills it before boot.
import type {json_rpc_event} from '../../../../../platform/rpc/types';
import type {DevicesEvents} from '../../../public/ports/devices.events.port';
import type {event_data_t} from '../../../public/types/devices.eventData.types';
import type {
    DeviceObservation,
    ResourceObservation
} from '../../../public/types/devices.journalObservation.types';
import type {OrganizationRuleEvaluationRequest} from '../../../public/types/devices.ruleEvaluation.types';

// One slot, filled by app wiring before boot.
const slot: {events?: DevicesEvents} = {};

export function setDevicesEvents(events: DevicesEvents | undefined): void {
    slot.events = events;
}

/** Forgets the organization's virtual projection routes; nothing while unset. */
export function invalidateVirtualProjectionRoutes(
    organizationId: string
): void {
    slot.events?.invalidateVirtualProjectionRoutes(organizationId);
}

/** Forgets the organization's BLU routes; resolves at once while unset. */
export function invalidateBluetoothStatusRoutes(
    organizationId: string
): Promise<void> {
    return slot.events
        ? slot.events.invalidateBluetoothStatusRoutes(organizationId)
        : Promise.resolve();
}

/** Forgets one gateway's BLU routes; resolves with generation 0 (none) while unset. */
export function invalidateBluetoothStatusRoutesForGateway(
    organizationId: string,
    gatewayExternalId: string
): Promise<number> {
    return slot.events
        ? slot.events.invalidateBluetoothStatusRoutesForGateway(
              organizationId,
              gatewayExternalId
          )
        : Promise.resolve(0);
}

/** Forgets the organization's local BLU routes; nothing while unset. */
export function invalidateLocalBluetoothStatusRoutes(
    organizationId: string
): void {
    slot.events?.invalidateLocalBluetoothStatusRoutes(organizationId);
}

/** Forgets one gateway's local BLU routes; nothing while unset. */
export function invalidateLocalBluetoothStatusRoutesForGateway(
    organizationId: string,
    gatewayExternalId: string
): void {
    slot.events?.invalidateLocalBluetoothStatusRoutesForGateway(
        organizationId,
        gatewayExternalId
    );
}

/** Asks alerts to re-check the organization's rules; nothing while unset. */
export function scheduleOrganizationRuleEvaluation(
    input: OrganizationRuleEvaluationRequest
): void {
    slot.events?.scheduleOrganizationRuleEvaluation(input);
}

/** Closes a device's live session; false (none closed) while unset. */
export function closeDeviceSession(shellyID: string, reason: string): boolean {
    return slot.events
        ? slot.events.closeDeviceSession(shellyID, reason)
        : false;
}

/** Whether the event journal is running; false (nothing journaled) while unset. */
export function isEventJournalStarted(): boolean {
    return slot.events ? slot.events.isEventJournalStarted() : false;
}

/** Whether a device event should be journaled now; false while unset. */
export function shouldJournalDeviceEvent(
    organizationId: string,
    deviceId: string,
    eventType: string,
    nowMs?: number
): boolean {
    return slot.events
        ? slot.events.shouldJournalDeviceEvent(
              organizationId,
              deviceId,
              eventType,
              nowMs
          )
        : false;
}

/** Queues one device journal row; false (not queued) while unset. */
export function enqueueDeviceObservation(input: DeviceObservation): boolean {
    return slot.events ? slot.events.enqueueDeviceObservation(input) : false;
}

/** Queues one inventory or group journal row; false (not queued) while unset. */
export function enqueueResourceObservation(
    input: ResourceObservation
): boolean {
    return slot.events ? slot.events.enqueueResourceObservation(input) : false;
}

/** Whether any plugin adds event metadata; false (no handlers) while unset. */
export function hasPluginMetadataHandlers(): boolean {
    return slot.events ? slot.events.hasPluginMetadataHandlers() : false;
}

/** Lets the plugins add metadata; resolves with the event unchanged while unset. */
export function sendPluginMetadata(
    event: json_rpc_event,
    eventData: event_data_t
): Promise<json_rpc_event> {
    return slot.events
        ? slot.events.sendPluginMetadata(event, eventData)
        : Promise.resolve(event);
}

/** Tells the plugins about a sent event; nothing while unset. */
export function notifyPluginEvent(
    event: json_rpc_event,
    eventData?: event_data_t
): void {
    slot.events?.notifyPluginEvent(event, eventData);
}
