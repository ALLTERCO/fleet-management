/** One thing worth telling a human about, with the evidence behind it. */
export interface Concern {
    kind: 'site_down' | 'devices_offline' | 'alerts_open';
    /** How much attention it deserves, relative to the others here. */
    severity: 'critical' | 'warning' | 'info';
    headline: string;
    /** What the agent should look at next. Never a guess at the cause. */
    evidence: string[];
    deviceIds: string[];
}
