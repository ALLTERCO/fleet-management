// Live sockets of unapproved waiting-room devices so a read-only probe can reach them

export interface WaitingRoomProbe {
    sendRpc(method: string): Promise<unknown | null>;
}

export interface WaitingRoomProbeRegistration {
    organizationId: string;
    reportedExternalId: string;
    probe: WaitingRoomProbe;
}
