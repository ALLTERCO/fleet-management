import * as path from 'node:path';

import type {MediaAssetUser} from '../types/placesDashboardsMediaAssetLibraryServices.types';

export function backgroundThumbName(originalName: string): string {
    const parsed = path.parse(originalName);
    return `${parsed.name}_thumb.png`;
}

export function backgroundDisplayName(originalName: string): string {
    const parsed = path.parse(originalName);
    return `${parsed.name}_display.png`;
}

export function backgroundThumbNames(originalName: string): string[] {
    const parsed = path.parse(originalName);
    return Array.from(
        new Set([
            backgroundThumbName(originalName),
            `${parsed.name}_thumb${parsed.ext}`
        ])
    );
}

export function safeOrgSegment(
    orgId: string | undefined | null
): string | null {
    if (!orgId) return null;
    const sanitized = orgId.replace(/[^a-zA-Z0-9._-]/g, '_');
    return sanitized.length > 0 ? sanitized : null;
}

export function userIsPlatformAdmin(user?: MediaAssetUser | null): boolean {
    return user?.isPlatformAdmin === true;
}

export function userCanCrossOrganizations(
    user?: MediaAssetUser | null
): boolean {
    return userIsPlatformAdmin(user) && user?.tenantPinned !== true;
}
