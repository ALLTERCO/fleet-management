import {Injectable} from '@nestjs/common';

import {EventJournal} from '../../modules/ai-assistant/application/services/ai/eventJournal';
import {EventJournalDebug} from '../../modules/ai-assistant/application/services/ai/eventJournalDebug';
import {AlertEvaluationPort} from '../../modules/alerts-notifications/application/services/alert/evaluationPort';
import {SessionProof} from '../../modules/device-connection/application/services/deviceIngress/sessionProof';
import {PluginEventPort} from '../../modules/integrations/application/services/plugins/pluginEventPort';
import {BluetoothStatusRouteCache} from '../../modules/virtual-devices/application/services/virtualDevice/bluetoothStatusRouteCache';
import {VirtualProjectionRouteCache} from '../../modules/virtual-devices/application/services/virtualDevice/virtualProjectionRouteCache';

import type {DevicesEvents} from '../../modules/devices/public/ports/devices.events.port';
import type {event_data_t} from '../../modules/devices/public/types/devices.eventData.types';
import type {
    DeviceObservation,
    ResourceObservation
} from '../../modules/devices/public/types/devices.journalObservation.types';
import type {OrganizationRuleEvaluationRequest} from '../../modules/devices/public/types/devices.ruleEvaluation.types';
import type {json_rpc_event} from '../../platform/rpc/types';

/**
 * devices' events port over virtual-devices' route caches, alerts' rule
 * evaluation, device-connection's live sessions, ai-assistant's event
 * journal and integrations' plugin event notifier.
 */
@Injectable()
export class DevicesEventsAdapter implements DevicesEvents {
    public constructor(
        private readonly eventJournal: EventJournal,
        private readonly eventJournalDebug: EventJournalDebug,
        private readonly evaluationPort: AlertEvaluationPort,
        private readonly routeCache: BluetoothStatusRouteCache,
        private readonly projectionRouteCache: VirtualProjectionRouteCache,
        private readonly pluginEventPort: PluginEventPort,
        private readonly sessionProof: SessionProof
    ) {}

    public invalidateVirtualProjectionRoutes(organizationId: string): void {
        this.projectionRouteCache.invalidateVirtualProjectionRoutes(
            organizationId
        );
    }

    public invalidateBluetoothStatusRoutes(
        organizationId: string
    ): Promise<void> {
        return this.routeCache.invalidateBluetoothStatusRoutes(organizationId);
    }

    public invalidateBluetoothStatusRoutesForGateway(
        organizationId: string,
        gatewayExternalId: string
    ): Promise<number> {
        return this.routeCache.invalidateBluetoothStatusRoutesForGateway(
            organizationId,
            gatewayExternalId
        );
    }

    public invalidateLocalBluetoothStatusRoutes(organizationId: string): void {
        this.routeCache.invalidateLocalBluetoothStatusRoutes(organizationId);
    }

    public invalidateLocalBluetoothStatusRoutesForGateway(
        organizationId: string,
        gatewayExternalId: string
    ): void {
        this.routeCache.invalidateLocalBluetoothStatusRoutesForGateway(
            organizationId,
            gatewayExternalId
        );
    }

    public scheduleOrganizationRuleEvaluation(
        input: OrganizationRuleEvaluationRequest
    ): void {
        this.evaluationPort.scheduleOrganizationRuleEvaluation(input);
    }

    // The function deviceConnection's facade delegates to: sync during boot.
    public closeDeviceSession(shellyID: string, reason: string): boolean {
        return this.sessionProof.closeDeviceSession(shellyID, reason);
    }

    // The journal calls go to the functions aiAssistant's facade delegates
    // to: sync during boot.
    public isEventJournalStarted(): boolean {
        return this.eventJournal.isEventJournalStarted();
    }

    public shouldJournalDeviceEvent(
        organizationId: string,
        deviceId: string,
        eventType: string,
        nowMs?: number
    ): boolean {
        return this.eventJournalDebug.shouldJournalDeviceEvent(
            organizationId,
            deviceId,
            eventType,
            nowMs
        );
    }

    public enqueueDeviceObservation(input: DeviceObservation): boolean {
        return this.eventJournal.enqueueDeviceObservation(input);
    }

    public enqueueResourceObservation(input: ResourceObservation): boolean {
        return this.eventJournal.enqueueResourceObservation(input);
    }

    public hasPluginMetadataHandlers(): boolean {
        return this.pluginEventPort.hasPluginMetadataHandlers();
    }

    public sendPluginMetadata(
        event: json_rpc_event,
        eventData: event_data_t
    ): Promise<json_rpc_event> {
        return this.pluginEventPort.sendPluginMetadata(event, eventData);
    }

    public notifyPluginEvent(
        event: json_rpc_event,
        eventData?: event_data_t
    ): void {
        this.pluginEventPort.notifyPluginEvent(event, eventData);
    }
}
