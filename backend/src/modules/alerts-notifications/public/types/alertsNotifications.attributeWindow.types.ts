// Shapes of alerts-notifications' attribute-window port.
import type {AggregateBucket} from '../../../../platform/shared/utils/bucketPick';
import type {
    AttributeAggregation,
    AttributeMetric
} from '../../../../types/api/analytics';

/** Input of one contributors read: devices, window, bucket, metric and aggregation. */
export interface AlertsNotificationsContributorsQuery {
    shellyIDs: string[];
    from: Date;
    to: Date;
    bucket: AggregateBucket;
    metric: AttributeMetric;
    aggregation: AttributeAggregation;
}
