// Tier 3/4 result cache; invalidateDevice clears it, cached null means unclassified

import {Injectable} from '@nestjs/common';
import {NullableDeviceCache} from '@platform/shared/services/nullableDeviceCache';

import type {ClassificationResult} from '../types/energyClassifier.types';

export class EnergyClassifierCache extends NullableDeviceCache<
    string,
    ClassificationResult
> {}

/** What EnergyClassifierCacheService offers its takers. */
interface EnergyClassifierCacheServiceContract
    extends Pick<EnergyClassifierCacheService, 'energyClassifierCache'> {}

@Injectable()
export class EnergyClassifierCacheService
    implements EnergyClassifierCacheServiceContract
{
    readonly energyClassifierCache = new EnergyClassifierCache();
}
