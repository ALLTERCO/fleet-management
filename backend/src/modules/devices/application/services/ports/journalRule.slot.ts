// The slot behind devices' journal rule port; app wiring fills it before boot.
import type {DevicesJournalRule} from '../../../public/ports/devices.journalRule.port';

// One slot, filled by app wiring before boot.
const slot: {rule?: DevicesJournalRule} = {};

export function setDevicesJournalRule(
    rule: DevicesJournalRule | undefined
): void {
    slot.rule = rule;
}

function wired(): DevicesJournalRule {
    if (!slot.rule) {
        throw new Error('Devices journal rule port is not wired');
    }
    return slot.rule;
}

export function shouldJournalDeviceEvent(
    organizationId: string,
    deviceId: string,
    eventType: string,
    nowMs?: number
): boolean {
    return wired().shouldJournalDeviceEvent(
        organizationId,
        deviceId,
        eventType,
        nowMs
    );
}
