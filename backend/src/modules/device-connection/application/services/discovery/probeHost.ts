// SoT for "ask a Shelly about itself" — admitDevice composes this with WS.SetConfig + reboot.

import {Injectable} from '@nestjs/common';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    MAX_DEVICE_INFO_BYTES,
    rejectIfBadShape
} from '../../utils/deviceConnectionProbeHost.util';
import {serviceUnavailable} from '../../utils/deviceConnectionUnavailable.util';
import {CrossReference} from './crossReference';
import {deviceHostFromInput} from './deviceHostGuard';

import type {DeviceHostTarget} from '../../types/discovery/deviceConnectionDeviceHostGuard.types';
import type {ShellyDeviceInfo} from '../../types/discovery/deviceConnectionProbeHost.types';

const DEFAULT_HTTP_TIMEOUT_MS = 5_000;

interface ProbeHostInput {
    host: string;
    organizationId: string;
    httpTimeoutMs?: number;
}

interface ProbeHostResult {
    ip: string;
    shellyId: string;
    gen: 2 | 3 | 4;
    model: string;
    ver: string;
    mac: string;
    authRequired: boolean;
    authDomain: string | null;
    alreadyKnown: boolean;
    inWaitingRoom: boolean;
}

// Split so non-JSON responses surface as NotAShellyDevice, not "unreachable".
class HttpUnreachable extends Error {}
class HttpBadPayload extends Error {}

async function rpcGet(
    url: string,
    timeoutMs: number
): Promise<ShellyDeviceInfo> {
    let response: Response;
    try {
        response = await fetch(url, {
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs)
        });
    } catch (err) {
        throw new HttpUnreachable(
            err instanceof Error ? err.message : String(err)
        );
    }
    if (!response.ok) {
        throw new HttpUnreachable(`HTTP ${response.status} from ${url}`);
    }
    try {
        const declaredLength = Number(
            response.headers.get('content-length') ?? 0
        );
        if (
            Number.isFinite(declaredLength) &&
            declaredLength > MAX_DEVICE_INFO_BYTES
        ) {
            throw new Error('Device info response is too large');
        }
        if (!response.body) throw new Error('Device info response is empty');
        const reader = response.body.getReader();
        const chunks: Buffer[] = [];
        let bytes = 0;
        for (;;) {
            const {done, value} = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > MAX_DEVICE_INFO_BYTES) {
                await reader.cancel();
                throw new Error('Device info response is too large');
            }
            chunks.push(Buffer.from(value));
        }
        return JSON.parse(Buffer.concat(chunks).toString()) as ShellyDeviceInfo;
    } catch (err) {
        throw new HttpBadPayload(
            err instanceof Error ? err.message : String(err)
        );
    }
}

export async function fetchDeviceInfoOrUnavailable(
    target: DeviceHostTarget,
    timeoutMs: number,
    port = 80
): Promise<ShellyDeviceInfo> {
    try {
        const authority = port === 80 ? target.ip : `${target.ip}:${port}`;
        return await rpcGet(
            `http://${authority}/rpc/Shelly.GetDeviceInfo`,
            timeoutMs
        );
    } catch (err) {
        if (err instanceof HttpBadPayload) {
            throw new DomainError('NotAShellyDevice', {
                details: {host: target.host, ip: target.ip}
            });
        }
        throw serviceUnavailable('device', `unreachable at ${target.host}`);
    }
}

/** What ProbeHost offers its takers. */
interface ProbeHostContract extends Pick<ProbeHost, 'probeHost'> {}

@Injectable()
export class ProbeHost implements ProbeHostContract {
    public constructor(private readonly crossReference: CrossReference) {}

    // Read-only — auth presence reported, not enforced; admit enforces it.
    async probeHost(input: ProbeHostInput): Promise<ProbeHostResult> {
        const timeoutMs = input.httpTimeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
        const target = await deviceHostFromInput(input.host);
        const info = await fetchDeviceInfoOrUnavailable(target, timeoutMs);
        rejectIfBadShape(info, target);
        const gen = info.gen as 2 | 3 | 4;
        const mac = info.mac ?? '';
        const refs = await this.crossReference.crossReference({
            orgId: input.organizationId,
            hits: [
                {shellyId: info.id, ip: target.ip, model: info.model, gen, mac}
            ]
        });
        return {
            ip: target.ip,
            shellyId: info.id,
            gen,
            model: info.model,
            ver: info.ver,
            mac,
            authRequired: info.auth_en === true,
            authDomain: info.auth_domain ?? null,
            alreadyKnown: refs.known.has(info.id),
            inWaitingRoom: refs.inWaiting.has(info.id)
        };
    }
}
