// Functions other modules call; each forwards to the internal function and holds no state
import {Injectable} from '@nestjs/common';

import {EventJournal} from '../../application/services/ai/eventJournal';
import {EventJournalDebug} from '../../application/services/ai/eventJournalDebug';

import type {
    DeviceJournalDebugInput,
    DeviceJournalDebugResult,
    DeviceJournalObservation,
    ResourceJournalObservation
} from '../types/aiAssistant.types';

/** What other modules take from ai-assistant. */
@Injectable()
export class AiAssistantFacade {
    public constructor(
        private readonly eventJournal: EventJournal,
        private readonly eventJournalDebug: EventJournalDebug
    ) {}

    /** Queues one device row for the event journal; false when shed. */
    public enqueueDeviceObservation(input: DeviceJournalObservation): boolean {
        return this.eventJournal.enqueueDeviceObservation(input);
    }

    /** Queues one inventory or group lifecycle row; false when shed. */
    public enqueueResourceObservation(
        input: ResourceJournalObservation
    ): boolean {
        return this.eventJournal.enqueueResourceObservation(input);
    }

    /** Whether the event journal is running. */
    public isEventJournalStarted(): boolean {
        return this.eventJournal.isEventJournalStarted();
    }

    /** Whether a device event should be written to the journal now. */
    public shouldJournalDeviceEvent(
        organizationId: string,
        deviceId: string,
        eventType: string,
        nowMs: number = Date.now()
    ): boolean {
        return this.eventJournalDebug.shouldJournalDeviceEvent(
            organizationId,
            deviceId,
            eventType,
            nowMs
        );
    }

    /** Turns debug journaling on or off for one device. */
    public setDeviceJournalDebug(
        input: DeviceJournalDebugInput
    ): Promise<DeviceJournalDebugResult> {
        return this.eventJournalDebug.setDeviceJournalDebug(input);
    }
}
