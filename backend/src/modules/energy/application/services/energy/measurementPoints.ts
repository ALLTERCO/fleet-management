// Live candidates come from the status snapshot (only place componentKey shows)

import {
    flattenNumericFields,
    parseChannel,
    pointKey
} from '../../utils/energyMeasurementPoints.util';
import {classifyObservedField} from '../energyClassifier';

import type {
    HistoryPoint,
    MeasurementPointFact,
    MeasurementPointMergeInput,
    MeasurementPointSource,
    MergedMeasurementPoint,
    PointSource
} from '../../../public/types/energy.measurementPoints.types';

export type {
    HistoryPoint,
    MeasurementPointFact,
    MeasurementPointMergeInput,
    MeasurementPointSource,
    MergedMeasurementPoint,
    PointSource
};

export function deviceMeasurementPoints(
    dev: MeasurementPointSource
): MeasurementPointFact[] {
    if (!dev.status) return [];
    const seen = new Map<string, MeasurementPointFact>();
    for (const componentKey of Object.keys(dev.status)) {
        const compStatus = dev.status[componentKey];
        if (compStatus === null || typeof compStatus !== 'object') continue;
        collectComponentPoints(
            componentKey,
            compStatus as Record<string, unknown>,
            dev.config?.[componentKey],
            seen
        );
    }
    return [...seen.values()];
}

function collectComponentPoints(
    componentKey: string,
    compStatus: Record<string, unknown>,
    config: unknown,
    seen: Map<string, MeasurementPointFact>
): void {
    const channel = parseChannel(componentKey);
    for (const [fieldName, value] of flattenNumericFields(compStatus)) {
        const result = classifyObservedField({componentKey, fieldName, config});
        if (!result) continue;
        const point: MeasurementPointFact = {
            componentKey,
            channel,
            phase: result.phase,
            tag: result.tag,
            electricalDomain: result.domain,
            sampleValue: value
        };
        seen.set(pointKey(point), point);
    }
}
