// Configure a LAN Shelly's outbound WS at FM, reboot it, record the auto-admission intent

import {readFileSync} from 'node:fs';

import {Injectable} from '@nestjs/common';
import {envStr} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {DomainError} from '@platform/shared/errors/domainError';
import {getLogger} from '@platform/shared/services/logging/logger';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {chunkPemForUpload} from '../../utils/certificate/slotMap';
import {
    ADMIT_REBOOT_OPERATION,
    admissionResult,
    authFailed,
    crossOrgAdmitRefused,
    isCrossOrgConflict,
    REBOOT_DELAY_MS,
    rejectIfAuthMissingForMutation,
    retagWithOperation
} from '../../utils/deviceConnectionAdmitDevice.util';
import {rejectIfBadShape} from '../../utils/deviceConnectionProbeHost.util';
import {serviceUnavailable} from '../../utils/deviceConnectionUnavailable.util';
import {
    isTlsUrl,
    SSL_CA_BUILT_IN,
    SSL_CA_UNVERIFIED,
    SSL_CA_USER
} from '../../utils/deviceConnectionWsTrust.util';
import {digestAuth} from '../../utils/discovery/digestAuth';
import {configuredSslCa, isPublicDnsHost} from '../deviceIngress/wsTrust';
import {deviceHostFromInput} from './deviceHostGuard';
import {recordPendingAdmission} from './pendingAdmissionRepo';
import {fetchDeviceInfoOrUnavailable} from './probeHost';

import type {
    AdmitDeviceInput,
    AdmitDeviceResult
} from '../../types/deviceConnectionAdmitDevice.types';
import type {DeviceHostTarget} from '../../types/discovery/deviceConnectionDeviceHostGuard.types';
import type {ShellyDeviceInfo} from '../../types/discovery/deviceConnectionProbeHost.types';

const DEFAULT_HTTP_TIMEOUT_MS = 5_000;

interface RpcPostArgs {
    url: string;
    body: Record<string, unknown>;
    timeoutMs: number;
    password?: string;
}

// /rpc is the path Shelly Gen2+ exposes; the digest URI field MUST match.
const RPC_URI_PATH = '/rpc';

interface AdmissionIntent {
    info: ShellyDeviceInfo;
    target: DeviceHostTarget;
    input: AdmitDeviceInput;
    ttlSeconds: number;
}

interface DeviceCallContext {
    target: DeviceHostTarget;
    timeoutMs: number;
    password?: string;
}

/** What AdmitDevice offers its takers. */
interface AdmitDeviceContract extends Pick<AdmitDevice, 'admitDevice'> {}

@Injectable()
export class AdmitDevice implements AdmitDeviceContract {
    private readonly logger = getLogger('discovery-admit');

    // auto: uploaded CA if a PEM exists, else built-in bundle for public DNS, else no check
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private async sslCaForOutboundWs(ctx: DeviceCallContext): Promise<string> {
        const configured = configuredSslCa();
        if (configured !== 'auto') return configured;
        const server = AdmitDevice.outboundWsUrl();
        if (!isTlsUrl(server)) {
            return this.warnUnverified('the device address is not wss://');
        }
        const pem = this.readTrustAnchorPem();
        if (pem) {
            try {
                await AdmitDevice.uploadUserCa(ctx, pem);
                return SSL_CA_USER;
            } catch (err) {
                this.logger.warn('uploading the device CA failed', {err});
                return this.warnUnverified(
                    'the CA upload to the device failed'
                );
            }
        }
        if (isPublicDnsHost(server)) return SSL_CA_BUILT_IN;
        return this.warnUnverified(
            'no CA is configured for a non-public address'
        );
    }

    private warnUnverified(reason: string): string {
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceWsUnverifiedTotal
        );
        this.logger.warn(
            'device will not verify the Fleet certificate (ssl_ca *): %s',
            reason
        );
        return SSL_CA_UNVERIFIED;
    }

    private readTrustAnchorPem(): string | null {
        const path = tuning.deviceIngress.wsCaPemFile;
        if (!path) return null;
        try {
            const pem = readFileSync(path, 'utf8').trim();
            return pem.length > 0 ? pem : null;
        } catch (err) {
            this.logger.warn('cannot read FM_DEVICE_WS_CA_PEM_FILE', {err});
            return null;
        }
    }

    private async configureOutboundWs(ctx: DeviceCallContext): Promise<void> {
        await AdmitDevice.rpcPost({
            url: `http://${ctx.target.ip}${RPC_URI_PATH}`,
            body: {
                id: 1,
                method: 'Ws.SetConfig',
                params: {
                    config: {
                        enable: true,
                        server: AdmitDevice.outboundWsUrl(),
                        ssl_ca: await this.sslCaForOutboundWs(ctx)
                    }
                }
            },
            timeoutMs: ctx.timeoutMs,
            password: ctx.password
        });
    }

    private async recordIntent(intent: AdmissionIntent): Promise<void> {
        try {
            await recordPendingAdmission({
                shellyId: intent.info.id,
                organizationId: intent.input.organizationId,
                groupId: intent.input.groupId,
                createdBy: intent.input.actorId,
                ttlSeconds: intent.ttlSeconds
            });
        } catch (err) {
            if (isCrossOrgConflict(err)) {
                this.logger.warn(
                    'AdmitDevice refused: shellyId=%s already has a live admission intent for a different org (requested org=%s)',
                    intent.info.id,
                    intent.input.organizationId
                );
                throw crossOrgAdmitRefused(
                    intent.info.id,
                    intent.input.organizationId
                );
            }
            throw err;
        }
        this.logger.info(
            'AdmitDevice ok host=%s ip=%s shellyId=%s gen=%d org=%s',
            intent.target.host,
            intent.target.ip,
            intent.info.id,
            intent.info.gen,
            intent.input.organizationId
        );
    }

    async admitDevice(input: AdmitDeviceInput): Promise<AdmitDeviceResult> {
        const timeoutMs = input.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
        const target = await deviceHostFromInput(input.host);
        const info = await fetchDeviceInfoOrUnavailable(target, timeoutMs);
        rejectIfBadShape(info, target);
        rejectIfAuthMissingForMutation(info, input);
        const ctx: DeviceCallContext = {
            target,
            timeoutMs,
            password: input.password
        };
        await this.configureOutboundWs(ctx);
        await AdmitDevice.rebootDevice(ctx);
        const ttlSeconds = AdmitDevice.admissionTtlSeconds();
        await this.recordIntent({info, target, input, ttlSeconds});
        return admissionResult(info, ttlSeconds);
    }

    // FM_DEVICE_WS_URL overrides; fallback swaps http to ws on FM_PUBLIC_BASE_URL
    private static outboundWsUrl(): string {
        const explicit = tuning.deviceIngress.deviceWsUrl;
        if (explicit) return explicit;
        const pub = envStr('FM_PUBLIC_BASE_URL', '');
        if (pub) return `${pub.replace(/^http/, 'ws')}/shelly`;
        return 'ws://fleet-manager:7011/shelly';
    }

    // Same chunking as the certificate push: the PEM can exceed one RPC frame.
    private static async uploadUserCa(
        ctx: DeviceCallContext,
        pem: string
    ): Promise<void> {
        const chunks = chunkPemForUpload(pem);
        for (const [i, data] of chunks.entries()) {
            await AdmitDevice.rpcPost({
                url: `http://${ctx.target.ip}${RPC_URI_PATH}`,
                body: {
                    id: 10 + i,
                    method: 'Shelly.PutUserCA',
                    params: {data, append: i < chunks.length - 1}
                },
                timeoutMs: ctx.timeoutMs,
                password: ctx.password
            });
        }
    }

    private static admissionTtlSeconds(): number {
        const raw = Number(envStr('FM_ADMISSION_TTL_SECONDS', '300'));
        return Number.isFinite(raw) && raw > 0 ? raw : 300;
    }

    // Every device RPC failure exits as a typed domain error tagged with the method
    private static async rpcPost(
        args: RpcPostArgs
    ): Promise<Record<string, unknown>> {
        const method = String(args.body.method ?? 'rpc');
        const response = await AdmitDevice.postWithOptionalDigest(args, method);
        return AdmitDevice.parseRpcResponse(response, method);
    }

    private static async postWithOptionalDigest(
        args: RpcPostArgs,
        method: string
    ): Promise<Response> {
        const first = await AdmitDevice.postRaw(args, method);
        if (first.status !== 401) return first;
        if (!args.password) {
            await AdmitDevice.drainBody(first);
            throw authFailed(method, 'no-password');
        }
        return AdmitDevice.retryWithDigest(args, method, first);
    }

    private static async retryWithDigest(
        args: RpcPostArgs,
        method: string,
        challenge: Response
    ): Promise<Response> {
        const wwwAuthenticate = challenge.headers.get('www-authenticate');
        await AdmitDevice.drainBody(challenge);
        if (!wwwAuthenticate) throw authFailed(method, 'no-challenge');
        const authorization = digestAuth({
            wwwAuthenticate,
            password: args.password!,
            method: 'POST',
            uri: RPC_URI_PATH
        });
        const retried = await AdmitDevice.postRaw(args, method, authorization);
        if (retried.status === 401) {
            await AdmitDevice.drainBody(retried);
            throw authFailed(method, 'rejected');
        }
        return retried;
    }

    // Drain the body or undici keeps the socket pooled; 401-only bursts leak sockets
    private static async drainBody(response: Response): Promise<void> {
        if (!response.body) return;
        try {
            await response.body.cancel();
        } catch {
            // already closed — nothing to do
        }
    }

    private static async postRaw(
        args: RpcPostArgs,
        method: string,
        authorization?: string
    ): Promise<Response> {
        const headers: Record<string, string> = {
            'content-type': 'application/json'
        };
        if (authorization) headers.authorization = authorization;
        try {
            return await fetch(args.url, {
                method: 'POST',
                headers,
                body: JSON.stringify(args.body),
                signal: AbortSignal.timeout(args.timeoutMs)
            });
        } catch (err) {
            throw DomainError.operationFailed(method, err);
        }
    }

    private static async parseRpcResponse(
        response: Response,
        method: string
    ): Promise<Record<string, unknown>> {
        if (!response.ok) {
            throw serviceUnavailable(
                'device',
                `HTTP ${response.status} on ${method}`
            );
        }
        const parsed = (await response.json()) as {
            result?: unknown;
            error?: {code?: number; message?: string};
        };
        if (parsed.error) {
            throw DomainError.operationFailed(
                method,
                parsed.error.message ?? String(parsed.error.code ?? 'error')
            );
        }
        return (parsed.result ?? {}) as Record<string, unknown>;
    }

    // Ws.SetConfig on Gen2+ applies only after reboot; surface a failed reboot to the caller
    private static async rebootDevice(ctx: DeviceCallContext): Promise<void> {
        try {
            await AdmitDevice.rpcPost({
                url: `http://${ctx.target.ip}${RPC_URI_PATH}`,
                body: {
                    id: 2,
                    method: 'Shelly.Reboot',
                    params: {delay_ms: REBOOT_DELAY_MS}
                },
                timeoutMs: ctx.timeoutMs,
                password: ctx.password
            });
        } catch (err) {
            throw retagWithOperation(err, ADMIT_REBOOT_OPERATION);
        }
    }
}
