// In-memory mirror of fm.energy_classification for tier 1, loaded lazily per component

import {Injectable} from '@nestjs/common';
import {NullableDeviceCache} from '@platform/shared/services/nullableDeviceCache';

import type {EnergyClassificationRow} from '@contracts/energy';

interface ClassificationOverride {
    tag: string;
    domain: string;
    channel: number;
}

export class EnergyOverrideCache extends NullableDeviceCache<
    number,
    ClassificationOverride
> {
    // Replace a device's overrides wholesale so stale entries do not linger
    seedDevice(
        deviceId: number,
        rows: ReadonlyArray<EnergyClassificationRow>
    ): void {
        this.seed(
            deviceId,
            rows.map((r): readonly [string, ClassificationOverride] => [
                r.componentKey,
                {tag: r.tag, domain: r.domain, channel: r.channel}
            ])
        );
    }
}

/** What EnergyOverrideCacheService offers its takers. */
interface EnergyOverrideCacheServiceContract
    extends Pick<EnergyOverrideCacheService, 'energyOverrideCache'> {}

@Injectable()
export class EnergyOverrideCacheService
    implements EnergyOverrideCacheServiceContract
{
    readonly energyOverrideCache = new EnergyOverrideCache();
}
