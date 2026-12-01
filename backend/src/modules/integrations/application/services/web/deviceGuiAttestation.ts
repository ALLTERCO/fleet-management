import {DeviceConnectionProbeFacade} from '@modules/device-connection/public/facade/deviceConnection.probe.facade';
import {Injectable} from '@nestjs/common';
import {deviceGuiConfig} from '@platform/config/services/configDeviceGui.service';

import {
    DeviceGuiDiagnostics,
    deviceGuiNetworkOutcome
} from './deviceGuiDiagnostics';

import type {DeviceGuiOutcome} from '../../types/integrationsDeviceGui.types';

interface DeviceGuiAttestationResult {
    targetIp: string | null;
    outcome: DeviceGuiOutcome;
}

/** What device GUI attestation offers: the LAN IP of a device that proves its Shelly id. */
interface DeviceGuiAttestationContract {
    attestDeviceGuiIp(
        externalId: string,
        ips: string[],
        port?: number,
        sessionId?: string
    ): Promise<DeviceGuiAttestationResult>;
}

@Injectable()
export class DeviceGuiAttestation implements DeviceGuiAttestationContract {
    constructor(
        private readonly diagnostics: DeviceGuiDiagnostics,
        private readonly probe: DeviceConnectionProbeFacade
    ) {}

    async attestDeviceGuiIp(
        externalId: string,
        ips: string[],
        port = 80,
        sessionId?: string
    ): Promise<DeviceGuiAttestationResult> {
        const matches = await Promise.all(
            ips.map(async (ip) => {
                const startedAt = performance.now();
                try {
                    const info = await this.probe.fetchDeviceInfoOrUnavailable(
                        {host: ip, ip, normalized: ip},
                        deviceGuiConfig.connectTimeoutMs,
                        port
                    );
                    const matched =
                        info.id.toLowerCase() === externalId.toLowerCase();
                    this.diagnostics.recordDeviceGuiEvent({
                        stage: 'attestation',
                        outcome: matched
                            ? 'identity_matched'
                            : 'identity_mismatch',
                        level: matched ? 'info' : 'warn',
                        sessionId,
                        externalId,
                        targetIp: ip,
                        durationMs: performance.now() - startedAt
                    });
                    return {
                        matched,
                        outcome: matched
                            ? ('identity_matched' as const)
                            : ('identity_mismatch' as const)
                    };
                } catch (error) {
                    const outcome = deviceGuiNetworkOutcome(error);
                    this.diagnostics.recordDeviceGuiEvent({
                        stage: 'attestation',
                        outcome,
                        level: 'warn',
                        sessionId,
                        externalId,
                        targetIp: ip,
                        durationMs: performance.now() - startedAt,
                        error
                    });
                    return {matched: false, outcome};
                }
            })
        );
        for (let index = 0; index < ips.length; index++) {
            if (matches[index]?.matched) {
                return {
                    targetIp: ips[index] ?? null,
                    outcome: 'identity_matched'
                };
            }
        }
        return {
            targetIp: null,
            outcome:
                matches.find((result) => result.outcome === 'identity_mismatch')
                    ?.outcome ??
                matches.at(-1)?.outcome ??
                'unreachable'
        };
    }
}
