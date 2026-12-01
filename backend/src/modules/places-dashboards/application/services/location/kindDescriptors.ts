// Descriptors let the Location form render per kind: fields, options, parents, cascades

import {LOCATION_KIND_DESCRIPTORS} from '../../utils/placesDashboardsKindDescriptors.util';
import {allOptionSetDescriptors} from './optionSets';

import type {LocationKindsDescribeResponse} from '../../types/placesDashboardsKindDescriptors.types';

export function buildKindsDescribeResponse(): LocationKindsDescribeResponse {
    return {
        kinds: LOCATION_KIND_DESCRIPTORS,
        optionSets: allOptionSetDescriptors()
    };
}
