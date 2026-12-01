// Hourly carbon intensity contract: ElectricityMaps adapter or flat fallback without a key

import type {HourlyCarbonPoint} from '../../../public/types/energy.carbon.types';

export type {HourlyCarbonPoint};

export interface HourlyCarbonQuery {
    readonly zoneCode: string;
    readonly start: string;
    readonly end: string;
}

export interface HourlyCarbonProvider {
    readonly source: 'electricitymaps' | 'static-lbm';
    fetchHourly(query: HourlyCarbonQuery): Promise<HourlyCarbonPoint[]>;
}
