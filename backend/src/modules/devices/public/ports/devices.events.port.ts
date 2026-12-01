// What devices' EventDistributor asks the modules above it while it spreads a
// change: virtual-devices' route caches, alerts' rule evaluation and
// device-connection's live sessions, ai-assistant's event journal and
// integrations' plugins. App provides the adapter under this class and fills
// devices' internal slot with it while Nest builds the context.
import type {json_rpc_event} from '../../../../platform/rpc/types';
import type {event_data_t} from '../types/devices.eventData.types';
import type {
    DeviceObservation,
    ResourceObservation
} from '../types/devices.journalObservation.types';
import type {OrganizationRuleEvaluationRequest} from '../types/devices.ruleEvaluation.types';

/** The upper modules' calls EventDistributor makes when it spreads a change. */
export abstract class DevicesEvents {
    /** Forgets the organization's virtual projection routes. */
    public abstract invalidateVirtualProjectionRoutes(
        organizationId: string
    ): void;

    /** Forgets the organization's BLU routes here and in the shared cache. */
    public abstract invalidateBluetoothStatusRoutes(
        organizationId: string
    ): Promise<void>;

    /** Forgets one gateway's BLU routes; resolves with the shared generation. */
    public abstract invalidateBluetoothStatusRoutesForGateway(
        organizationId: string,
        gatewayExternalId: string
    ): Promise<number>;

    /** Forgets the organization's BLU routes in this process only. */
    public abstract invalidateLocalBluetoothStatusRoutes(
        organizationId: string
    ): void;

    /** Forgets one gateway's BLU routes in this process only. */
    public abstract invalidateLocalBluetoothStatusRoutesForGateway(
        organizationId: string,
        gatewayExternalId: string
    ): void;

    /** Asks alerts to re-check the organization's rules. */
    public abstract scheduleOrganizationRuleEvaluation(
        input: OrganizationRuleEvaluationRequest
    ): void;

    /** Closes this process's live session of a device; false when none. */
    public abstract closeDeviceSession(
        shellyID: string,
        reason: string
    ): boolean;

    /** Whether ai-assistant's event journal is running. */
    public abstract isEventJournalStarted(): boolean;

    /** Whether a device event should be written to the journal now. */
    public abstract shouldJournalDeviceEvent(
        organizationId: string,
        deviceId: string,
        eventType: string,
        nowMs?: number
    ): boolean;

    /** Queues one device row for the event journal; false when shed. */
    public abstract enqueueDeviceObservation(input: DeviceObservation): boolean;

    /** Queues one inventory or group lifecycle row; false when shed. */
    public abstract enqueueResourceObservation(
        input: ResourceObservation
    ): boolean;

    /** Whether any plugin wants to add metadata to outgoing events. */
    public abstract hasPluginMetadataHandlers(): boolean;

    /** Lets the plugins add metadata; resolves with the event to send. */
    public abstract sendPluginMetadata(
        event: json_rpc_event,
        eventData: event_data_t
    ): Promise<json_rpc_event>;

    /** Tells the plugins about an event that was sent. */
    public abstract notifyPluginEvent(
        event: json_rpc_event,
        eventData?: event_data_t
    ): void;
}
