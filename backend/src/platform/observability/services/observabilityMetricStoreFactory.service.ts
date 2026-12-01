import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {LabeledSeriesMap} from './observabilityLabeledSeriesMap.service';
import {ObservabilityMetricStore} from './observabilityMetricStore.service';

/** What ObservabilityMetricStoreFactory offers its takers. */
export interface ObservabilityMetricStoreFactoryContract
    extends Pick<ObservabilityMetricStoreFactory, 'build'> {}

/** Builds the metric store; the slot calls it because metrics are recorded before Nest boots. */
@Injectable()
export class ObservabilityMetricStoreFactory
    implements ObservabilityMetricStoreFactoryContract
{
    static create(): ObservabilityMetricStore {
        return new ObservabilityMetricStoreFactory().build();
    }

    build(): ObservabilityMetricStore {
        const {labeledSeriesPerNameMax, labeledNameMax} = tuning.observability;
        return new ObservabilityMetricStore(
            new LabeledSeriesMap({
                perNameMax: labeledSeriesPerNameMax,
                nameMax: labeledNameMax,
                overflowExcess: true
            }),
            new LabeledSeriesMap({
                perNameMax: labeledSeriesPerNameMax,
                nameMax: labeledNameMax,
                overflowExcess: false
            })
        );
    }
}
