export interface DeviceIngressRateLimitInput {
    scope: string;
    actor: string;
    capacityPerMinute: number;
}
