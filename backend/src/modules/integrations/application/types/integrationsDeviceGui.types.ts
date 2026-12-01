import type {user_t} from '@platform/rpc/types';

export type DeviceGuiOutcome =
    | 'requested'
    | 'success'
    | 'replaced'
    | 'revoked'
    | 'closed'
    | 'auth_required'
    | 'disabled'
    | 'https_required'
    | 'invalid_device_id'
    | 'device_not_found'
    | 'access_denied'
    | 'no_private_ip'
    | 'identity_matched'
    | 'identity_mismatch'
    | 'unreachable'
    | 'invalid_session'
    | 'session_expired'
    | 'secret_mismatch'
    | 'token_invalid'
    | 'user_mismatch'
    | 'device_changed'
    | 'request_too_large'
    | 'rate_limited'
    | 'upgrade_rejected'
    | 'origin_refused'
    | 'timeout'
    | 'connection_refused'
    | 'connection_reset'
    | 'client_aborted'
    | 'upstream_error'
    | 'internal_error';

export interface DeviceGuiSessionRecord {
    version: 2;
    slotId: string;
    sessionId: string;
    deviceId: number;
    externalId: string;
    targetIp: string;
    userId: string;
    organizationId: string | null;
    cookieHash: string;
    encryptedToken: string;
    expiresAt: number;
}

export interface DeviceGuiIdentitySource {
    getDeviceRows(
        deviceIds: number[]
    ): Promise<Array<{id: number; external_id: string; jdoc?: unknown}>>;
}

export interface DeviceGuiTarget {
    session: DeviceGuiSessionRecord;
    user: user_t;
    deviceId: number;
    externalId: string;
    ips: string[];
}
