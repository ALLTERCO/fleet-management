import type {DeviceIngressRateLimitInput} from '../types/deviceConnectionRateLimits.types';

export function bucketKey(input: DeviceIngressRateLimitInput): string {
    return `device-ingress:${input.scope}:${input.actor}`;
}
