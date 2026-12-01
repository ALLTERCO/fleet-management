// The slot behind energy's report-settings port; app wiring fills it before boot.
import type {EnergyReportSettings} from '../../../public/ports/energy.reportSettings.port';

// One slot, filled by app wiring before boot.
const slot: {settings?: EnergyReportSettings} = {};

export function setEnergyReportSettings(
    settings: EnergyReportSettings | undefined
): void {
    slot.settings = settings;
}

/** The report timezone from reports; rejects while unset. */
export function reportTimezoneFor(
    orgId: string,
    paramTimezone: string | undefined
): Promise<string> {
    return slot.settings
        ? slot.settings.reportTimezoneFor(orgId, paramTimezone)
        : Promise.reject(new Error('Energy report settings port is not wired'));
}

function wiredSettings(): EnergyReportSettings {
    if (!slot.settings) {
        throw new Error('Energy report settings port is not wired');
    }
    return slot.settings;
}

/** When a report artifact made at `nowMs` (default: now) expires; throws while unset. */
export function reportArtifactExpiresAt(nowMs?: number): string {
    return wiredSettings().reportArtifactExpiresAt(nowMs);
}

/** The report artifact lifetime in seconds; throws while unset. */
export function reportArtifactTtlSec(): number {
    return wiredSettings().reportArtifactTtlSec();
}
