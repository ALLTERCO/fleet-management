import {Injectable} from '@nestjs/common';

import {EventJournalDebug} from '../../modules/ai-assistant/application/services/ai/eventJournalDebug';

import type {DevicesJournalRule} from '../../modules/devices/public/ports/devices.journalRule.port';

/** devices' journal rule port over ai-assistant's event journal debug rule. */
@Injectable()
export class DevicesConnectionJournalRuleAdapter implements DevicesJournalRule {
    public constructor(private readonly eventJournalDebug: EventJournalDebug) {}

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
}
