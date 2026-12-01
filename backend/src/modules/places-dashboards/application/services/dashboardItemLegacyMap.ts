// Pure map from AddItem (type, item, sub_item) to typed FK params, testable without the DB

import {Injectable} from '@nestjs/common';
import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';

import {PLACES_METRIC} from '../types/placesDashboardsMetrics.types';

import type {DashboardItemKind} from '@contracts/dashboard';
import type {TypedRefFields} from '../types/placesDashboardsDashboardItemLegacyMap.types';

/** What DashboardItemLegacyMap offers its takers. */
interface DashboardItemLegacyMapContract
    extends Pick<DashboardItemLegacyMap, 'legacyToTyped'> {}

@Injectable()
export class DashboardItemLegacyMap implements DashboardItemLegacyMapContract {
    private readonly logger = getLogger('dashboard-legacy-map');

    legacyToTyped(
        kind: DashboardItemKind,
        item: number,
        sub_item: string | null
    ): TypedRefFields {
        const empty: TypedRefFields = {
            p_device_id: null,
            p_entity_sub_id: null,
            p_group_id: null,
            p_location_id: null,
            p_tag_id: null,
            p_action_id: null,
            p_widget_kind: null,
            p_widget_config: null
        };
        switch (kind) {
            case 'device':
                return {...empty, p_device_id: item};
            case 'entity':
                return {...empty, p_device_id: item, p_entity_sub_id: sub_item};
            case 'group':
                return {...empty, p_group_id: item};
            case 'location':
                return {...empty, p_location_id: item};
            case 'tag':
                return {...empty, p_tag_id: item};
            case 'action':
                return {...empty, p_action_id: item};
            default: {
                // widget — sub_item is JSON {id, ...config}.
                if (sub_item) {
                    try {
                        const cfg = JSON.parse(sub_item);
                        if (cfg && typeof cfg === 'object') {
                            return {
                                ...empty,
                                p_widget_kind:
                                    typeof cfg.id === 'string' ? cfg.id : null,
                                p_widget_config: cfg
                            };
                        }
                    } catch (err) {
                        // Count and drop poison sub_item so ops sees recurring malformed dashboard imports
                        incrementCounter(
                            PLACES_METRIC.dashboardLegacyWidgetParseErrors
                        );
                        this.logger.debug('legacy widget parse failed', {err});
                    }
                }
                return empty;
            }
        }
    }
}
