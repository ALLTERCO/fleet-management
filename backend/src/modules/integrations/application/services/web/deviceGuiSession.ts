import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';

import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {deviceGuiConfig} from '@platform/config/services/configDeviceGui.service';
import {getBatchByIds} from '@platform/database/PostgresProvider';
import {deviceGuiSessions} from '@platform/redis/services/redisServices.service';
import {SecretCrypto} from '@platform/shared/secretCrypto';
import {isPrivateDeviceIp} from '@platform/web/utils/webIpValidation.util';

import {
    createDeviceGuiSessionId,
    encodeDeviceGuiCookie,
    lanIpsFromJdoc,
    parseDeviceGuiCookie,
    sessionTargetsIdentity
} from '../../utils/integrationsDeviceGuiSession.util';
import {DeviceGuiAttestation} from './deviceGuiAttestation';
import {DeviceGuiDiagnostics} from './deviceGuiDiagnostics';

import type {user_t} from '@platform/rpc/types';
import type {CookieOptions} from 'express';
import type {
    DeviceGuiIdentitySource,
    DeviceGuiOutcome,
    DeviceGuiSessionRecord,
    DeviceGuiTarget
} from '../../types/integrationsDeviceGui.types';
import type {DeviceGuiIdentity} from '../../types/integrationsDeviceGuiSession.types';

export function deviceGuiCookieOptions(): CookieOptions {
    return {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        // Per top-level site, so another site's page cannot ride this cookie.
        partitioned: true,
        path: '/',
        maxAge: deviceGuiConfig.sessionTtlSec * 1000
    };
}

type DeviceGuiLaunchErrorCode =
    | 'not_configured'
    | 'not_found'
    | 'access_denied'
    | 'no_private_ip'
    | 'identity_unverified';

const defaultIdentitySource: DeviceGuiIdentitySource = {
    getDeviceRows: getBatchByIds
};

export async function resolveCurrentDevice(
    deviceId: number,
    source: DeviceGuiIdentitySource = defaultIdentitySource
): Promise<DeviceGuiIdentity | null> {
    const rows = await source.getDeviceRows([deviceId]);
    const row = rows[0];
    if (!row || row.id !== deviceId || typeof row.external_id !== 'string') {
        return null;
    }
    return {
        id: deviceId,
        externalId: row.external_id,
        ips: lanIpsFromJdoc(row.jdoc)
    };
}

/** What the device GUI session offers its takers: a launch for a device and the check of a presented session. */
interface DeviceGuiSessionContract {
    createDeviceGuiLaunch(input: {
        deviceId: number;
        user: user_t;
        token: string;
        currentCookie?: string;
        sessionId?: string;
    }): Promise<{
        guiUrl: string;
        cookie: string;
        replacedSessionId?: string;
        directUrl: string;
        expiresAt: number;
    }>;
    authorizeDeviceGuiSession(
        sessionId: string,
        cookieSecret: string
    ): Promise<DeviceGuiTarget | null>;
}

@Injectable()
export class DeviceGuiSession implements DeviceGuiSessionContract {
    constructor(
        private readonly attestation: DeviceGuiAttestation,
        private readonly diagnostics: DeviceGuiDiagnostics,
        private readonly guards: IdentityAccessWebGuards,
        private readonly secretCrypto: SecretCrypto
    ) {}

    private secretHash(secret: string): string {
        return createHash('sha256').update(secret).digest('base64url');
    }

    private sameSecret(presented: string, expectedHash: string): boolean {
        const actual = Buffer.from(this.secretHash(presented));
        const expected = Buffer.from(expectedHash);
        return (
            actual.length === expected.length &&
            timingSafeEqual(actual, expected)
        );
    }

    private sameUser(session: DeviceGuiSessionRecord, user: user_t): boolean {
        return (
            session.userId === (user.userId ?? user.username) &&
            session.organizationId === (user.organizationId ?? null)
        );
    }

    private async reusableSlotId(
        cookie: string | undefined,
        user: user_t
    ): Promise<string | undefined> {
        const parsed = parseDeviceGuiCookie(cookie ?? '');
        if (!parsed) return undefined;
        const session = this.parseSession(
            await deviceGuiSessions.get(parsed.sessionId)
        );
        if (!session || !this.sameUser(session, user)) return undefined;
        return this.sameSecret(parsed.secret, session.cookieHash) &&
            parsed.slotId === session.slotId
            ? parsed.slotId
            : undefined;
    }

    private sessionAad(sessionId: string): string {
        return `device-gui:${sessionId}`;
    }

    private parseSession(
        raw: string | null,
        includeExpired = false
    ): DeviceGuiSessionRecord | null {
        if (!raw) return null;
        try {
            const record = JSON.parse(raw) as DeviceGuiSessionRecord;
            if (
                record.version !== 2 ||
                !/^[a-f0-9]{24}$/.test(record.slotId) ||
                !/^[a-f0-9]{24}$/.test(record.sessionId) ||
                !Number.isSafeInteger(record.deviceId) ||
                record.deviceId <= 0 ||
                typeof record.externalId !== 'string' ||
                typeof record.targetIp !== 'string' ||
                !isPrivateDeviceIp(record.targetIp) ||
                typeof record.userId !== 'string' ||
                typeof record.cookieHash !== 'string' ||
                typeof record.encryptedToken !== 'string' ||
                !Number.isFinite(record.expiresAt)
            ) {
                return null;
            }
            return includeExpired || record.expiresAt > Date.now()
                ? record
                : null;
        } catch {
            return null;
        }
    }

    async createDeviceGuiLaunch(input: {
        deviceId: number;
        user: user_t;
        token: string;
        currentCookie?: string;
        sessionId?: string;
    }): Promise<{
        guiUrl: string;
        cookie: string;
        replacedSessionId?: string;
        directUrl: string;
        expiresAt: number;
    }> {
        if (!deviceGuiConfig.enabled) {
            throw new DeviceGuiLaunchError(
                'not_configured',
                'Device GUI proxy is not configured'
            );
        }
        const sessionId = input.sessionId ?? createDeviceGuiSessionId();
        const device = await this.requireLaunchDevice(
            input.deviceId,
            input.user
        );
        const attestation = await this.attestation.attestDeviceGuiIp(
            device.externalId,
            device.ips,
            80,
            sessionId
        );
        if (!attestation.targetIp) {
            throw new DeviceGuiLaunchError(
                'identity_unverified',
                'Device LAN identity could not be verified',
                attestation.outcome
            );
        }
        const targetIp = attestation.targetIp;
        const userId = input.user.userId ?? input.user.username;
        const slotId =
            (await this.reusableSlotId(input.currentCookie, input.user)) ??
            randomBytes(12).toString('hex');
        const cookieSecret = randomBytes(32).toString('base64url');
        const expiresAt = Date.now() + deviceGuiConfig.sessionTtlSec * 1000;
        const session: DeviceGuiSessionRecord = {
            version: 2,
            slotId,
            sessionId,
            deviceId: input.deviceId,
            externalId: device.externalId,
            targetIp,
            userId,
            organizationId: input.user.organizationId ?? null,
            cookieHash: this.secretHash(cookieSecret),
            encryptedToken: this.secretCrypto.encryptStringSecret(input.token, {
                additionalData: this.sessionAad(sessionId)
            }),
            expiresAt
        };
        const replacedSessionId = await deviceGuiSessions.create({
            slotId,
            sessionId,
            session: JSON.stringify(session),
            ttlSec: deviceGuiConfig.sessionTtlSec
        });
        await deviceGuiSessions.markAttested(
            sessionId,
            deviceGuiConfig.attestationTtlSec
        );
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'session',
            outcome: 'success',
            level: 'info',
            sessionId,
            deviceId: device.id,
            externalId: device.externalId,
            targetIp
        });
        return {
            guiUrl: `/api/device-gui/${sessionId}/`,
            cookie: encodeDeviceGuiCookie({
                slotId,
                sessionId,
                secret: cookieSecret
            }),
            replacedSessionId: replacedSessionId ?? undefined,
            directUrl: `http://${targetIp}/`,
            expiresAt
        };
    }

    async authorizeDeviceGuiSession(
        sessionId: string,
        cookieSecret: string
    ): Promise<DeviceGuiTarget | null> {
        const raw = await deviceGuiSessions.get(sessionId);
        if (!raw) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'invalid_session',
                level: 'debug',
                sessionId
            });
            return null;
        }
        const session = this.parseSession(raw, true);
        if (!session) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'invalid_session',
                level: 'warn',
                sessionId
            });
            return null;
        }
        if (session.expiresAt <= Date.now()) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'session_expired',
                level: 'info',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        if (!this.sameSecret(cookieSecret, session.cookieHash)) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'secret_mismatch',
                level: 'warn',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        let token: string;
        try {
            token = this.secretCrypto.decryptStringSecret(
                session.encryptedToken,
                {
                    additionalData: this.sessionAad(sessionId),
                    requireBinding: true
                }
            );
        } catch {
            await deviceGuiSessions.delete(sessionId);
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'token_invalid',
                level: 'error',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        const user = await identityAccess.getUserFromToken(token);
        if (!user) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'token_invalid',
                level: 'warn',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        if (!this.sameUser(session, user)) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'user_mismatch',
                level: 'warn',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        const device = await resolveCurrentDevice(session.deviceId);
        if (!device || !sessionTargetsIdentity(session, device)) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'device_changed',
                level: 'warn',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        if (!(await this.guards.canExecuteOnDevice(user, device.externalId))) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'session',
                outcome: 'access_denied',
                level: 'warn',
                sessionId,
                deviceId: session.deviceId,
                externalId: session.externalId,
                targetIp: session.targetIp
            });
            return null;
        }
        if (!(await deviceGuiSessions.isAttested(sessionId))) {
            const attestation = await this.attestation.attestDeviceGuiIp(
                session.externalId,
                [session.targetIp],
                80,
                sessionId
            );
            if (attestation.targetIp !== session.targetIp) {
                await deviceGuiSessions.delete(sessionId);
                this.diagnostics.recordDeviceGuiEvent({
                    stage: 'session',
                    outcome: 'device_changed',
                    level: 'warn',
                    sessionId,
                    deviceId: session.deviceId,
                    externalId: session.externalId,
                    targetIp: session.targetIp
                });
                return null;
            }
            await deviceGuiSessions.markAttested(
                sessionId,
                deviceGuiConfig.attestationTtlSec
            );
        }
        return {
            session,
            user,
            deviceId: device.id,
            externalId: device.externalId,
            ips: [session.targetIp]
        };
    }

    public async getDeviceGuiDirectInfo(input: {
        deviceId: number;
        user: user_t;
    }): Promise<{shellyID: string; deviceIp: string; guiUrl: string}> {
        const device = await this.requireLaunchDevice(
            input.deviceId,
            input.user
        );
        const deviceIp = device.ips[0]!;
        return {
            shellyID: device.externalId,
            deviceIp,
            guiUrl: `http://${deviceIp}/`
        };
    }

    private async requireLaunchDevice(
        deviceId: number,
        user: user_t
    ): Promise<DeviceGuiIdentity> {
        const device = await resolveCurrentDevice(deviceId);
        if (!device)
            throw new DeviceGuiLaunchError('not_found', 'Device not found');
        if (!(await this.guards.canExecuteOnDevice(user, device.externalId))) {
            throw new DeviceGuiLaunchError(
                'access_denied',
                'Device access denied'
            );
        }
        if (device.ips.length === 0) {
            throw new DeviceGuiLaunchError(
                'no_private_ip',
                'Device has no private LAN address'
            );
        }
        return device;
    }
}

export class DeviceGuiLaunchError extends Error {
    constructor(
        public readonly code: DeviceGuiLaunchErrorCode,
        message: string,
        public readonly outcome?: DeviceGuiOutcome
    ) {
        super(message);
    }
}
