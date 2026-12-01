import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {bluetoothTelemetryArbiter} from '../../../../../platform/redis/services/redisServices.service';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';

import type {
    BluetoothTelemetryArbiterPort,
    BluetoothTelemetrySourceClaim
} from '../../../../../platform/redis/ports';

/** What BluetoothTelemetryArbiter offers its takers. */
export interface BluetoothTelemetryArbiterContract
    extends Pick<BluetoothTelemetryArbiter, 'acceptBluetoothTelemetryClaims'> {}

@Injectable()
export class BluetoothTelemetryArbiter
    implements BluetoothTelemetryArbiterContract
{
    private readonly logger = getLogger('bluetooth-telemetry-arbiter');

    private lastErrorLogAt = 0;

    // Packet dedup is shared state: copies of one packet may reach different
    // processes through different gateways, so Redis decides which copy wins.
    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    async acceptBluetoothTelemetryClaims(
        claims: readonly BluetoothTelemetrySourceClaim[],
        options: {port?: BluetoothTelemetryArbiterPort; dedupMs?: number} = {}
    ): Promise<readonly boolean[]> {
        const {
            port = bluetoothTelemetryArbiter,
            dedupMs = tuning.virtualDevice.bluTelemetryDedupMs
        } = options;
        try {
            const accepted = await port.acceptMany(claims, dedupMs);
            for (let index = 0; index < claims.length; index++) {
                const claim = claims[index];
                const allowed = accepted[index] === true;
                this.observabilityRecorder.incrementCounter(
                    allowed
                        ? claim.primary
                            ? 'blu_telemetry_primary_accepted_total'
                            : 'blu_telemetry_secondary_accepted_total'
                        : 'blu_telemetry_secondary_suppressed_total'
                );
            }
            return accepted;
        } catch (error) {
            this.observabilityRecorder.incrementCounter(
                'blu_telemetry_arbiter_errors_total'
            );
            this.logArbiterFailure(error);
            // Redis loss must not drop primary telemetry. Secondary telemetry fails
            // closed because accepting every backup would multiply history rows.
            return claims.map((claim) => claim.primary);
        }
    }

    private logArbiterFailure(error: unknown): void {
        const now = Date.now();
        if (
            now - this.lastErrorLogAt <
            tuning.observability.getterWarnMinIntervalMs
        ) {
            return;
        }
        this.lastErrorLogAt = now;
        this.logger.error(
            'BLU telemetry packet dedup failed; accepting primaries only: %s',
            error instanceof Error ? error.message : String(error)
        );
    }
}
