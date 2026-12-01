// Real-time provider when API key is set, else flat curve from the org's LBM factor

import {Injectable} from '@nestjs/common';

import {buildStaticHourlyCarbonProvider} from '../../utils/energyStaticHourlyCarbonProvider.util';
import {ElectricityMapsProvider} from './electricityMapsProvider';

import type {HourlyCarbonProvider} from '../../types/report/hourlyCarbonProvider';

interface ProviderSelection {
    readonly apiKey: string;
    readonly url: string;
    readonly timeoutMs: number;
    readonly factorGPerKWh: number;
}

/** What GetHourlyCarbonProvider offers its takers. */
interface GetHourlyCarbonProviderContract
    extends Pick<GetHourlyCarbonProvider, 'getHourlyCarbonProvider'> {}

@Injectable()
export class GetHourlyCarbonProvider
    implements GetHourlyCarbonProviderContract
{
    public constructor(
        private readonly electricityMaps: ElectricityMapsProvider
    ) {}

    public getHourlyCarbonProvider(
        selection: ProviderSelection
    ): HourlyCarbonProvider {
        if (selection.apiKey.length > 0) {
            return this.electricityMaps.buildElectricityMapsProvider({
                apiKey: selection.apiKey,
                url: selection.url,
                timeoutMs: selection.timeoutMs
            });
        }
        return buildStaticHourlyCarbonProvider(selection.factorGPerKWh);
    }
}
