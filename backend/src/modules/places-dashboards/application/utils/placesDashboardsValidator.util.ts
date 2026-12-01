import {validateGeoShape} from './location/geoShape.utils';

import type {LocationGeoShape} from '../types/placesDashboardsGeoShape.types';

export function assertGeoCoherent(geo: unknown): void {
    if (geo === null || geo === undefined) return;
    validateGeoShape(geo as LocationGeoShape);
}

export function isString(v: unknown): v is string {
    return typeof v === 'string' && v.length > 0;
}
