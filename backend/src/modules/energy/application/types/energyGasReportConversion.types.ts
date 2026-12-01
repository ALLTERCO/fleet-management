import {type GasConversionDisclosure} from '../../public/types/energy.gasConversion.types';

import type {Energy15minCostRow} from '../../public/types/energy.reportPricing.types';

export interface PreparedGasReportConversion {
    currentRows: Energy15minCostRow[];
    priorByDevice: Map<number, number>;
    disclosures: GasConversionDisclosure[];
    pointQuantity(input: {
        device: number;
        channel: number;
        bucket: string;
        storedValue: number;
        direction?: 'consumption' | 'returned';
    }): number;
    displayQuantity(input: {
        device: number;
        bucket: string;
        storedValue: number;
        direction?: 'consumption' | 'returned';
    }): number;
}
