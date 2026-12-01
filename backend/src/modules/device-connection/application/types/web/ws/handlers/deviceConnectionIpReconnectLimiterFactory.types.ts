/** The limits of a per-IP reconnect limiter, as the ingress config sets them. */
export interface IpReconnectLimits {
    keyMax: number;
    windowMs: number;
    maxPerWindow: number;
    blockMs: number;
}
