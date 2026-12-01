export interface DeviceGuiIdentity {
    id: number;
    externalId: string;
    ips: string[];
}

export interface DeviceGuiCookie {
    slotId: string;
    sessionId: string;
    secret: string;
}
