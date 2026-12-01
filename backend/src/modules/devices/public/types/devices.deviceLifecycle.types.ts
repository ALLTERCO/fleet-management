/** What devices tells alerts-notifications about a deleted device. */
export interface DevicesDeletedDeviceAlertsInput {
    organizationId: string;
    deviceId: number;
    actorUserId: string | null;
    actorDisplayName: string | null;
    /** The Postgres transaction the alerts close in. */
    txId?: number;
}

/** One closed alert row; devices only hands it back to announce it. */
export interface DevicesClosedAlertRow {
    id: number;
    organization_id: string;
    rule_id: number;
    rule_kind: string;
    state: string;
    severity: string;
}
