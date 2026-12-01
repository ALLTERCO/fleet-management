// Port for an org's report timezone and artifact retention; not a Nest token

/** The report settings energy forwards to reports. */
export abstract class EnergyReportSettings {
    /** The IANA zone for a report: the caller's override, else the organization default. */
    public abstract reportTimezoneFor(
        orgId: string,
        paramTimezone: string | undefined
    ): Promise<string>;

    /** ISO time when a report artifact made at `nowMs` (default: now) expires. */
    public abstract reportArtifactExpiresAt(nowMs?: number): string;

    /** How long report artifacts and their records live, in seconds. */
    public abstract reportArtifactTtlSec(): number;
}
