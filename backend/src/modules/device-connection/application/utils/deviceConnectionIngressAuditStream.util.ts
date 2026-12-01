// Cap bounds memory while the drainer stalls; no TTL, expiry would delete unwritten rows
export const INGRESS_AUDIT_STREAM_CAP = 100_000;
