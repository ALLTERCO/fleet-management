import {Injectable} from '@nestjs/common';

import * as PostgresProvider from '../../../../../platform/database/PostgresProvider';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {identityAccess} from '../../../../identity-access/public/facade/identityAccess.facade';
import {readyDeviceMembershipCache} from '../ports/deviceMembershipCache.slot';

// Group, location and tag changes bump the access version; the time to live
// covers a lost cross-process signal.
const TTL_MS = 10_000;
const MAX_ORGANIZATIONS = 500;

interface Entry {
    version: number;
    readAtMs: number;
    rows: Promise<PostgresProvider.DeviceMembershipRow[]>;
}

/** What DeviceMembershipCache offers its takers. */
export interface DeviceMembershipCacheContract
    extends Pick<
        DeviceMembershipCache,
        'readDeviceMemberships' | '__resetDeviceMembershipCacheForTests'
    > {}

@Injectable()
export class DeviceMembershipCache implements DeviceMembershipCacheContract {
    private readonly entries = new BoundedMap<string, Entry>({
        maxSize: MAX_ORGANIZATIONS
    });

    readDeviceMemberships(
        organizationId: string,
        nowMs: number = Date.now()
    ): Promise<PostgresProvider.DeviceMembershipRow[]> {
        const version =
            identityAccess.getOrganizationAccessVersion(organizationId);
        const cached = this.entries.get(organizationId);
        if (
            cached &&
            cached.version === version &&
            nowMs - cached.readAtMs < TTL_MS
        ) {
            return cached.rows;
        }
        const rows = PostgresProvider.listDeviceMemberships(organizationId);
        const entry: Entry = {version, readAtMs: nowMs, rows};
        this.entries.set(organizationId, entry);
        rows.catch(() => {
            if (this.entries.get(organizationId) === entry) {
                this.entries.delete(organizationId);
            }
        });
        return rows;
    }

    __resetDeviceMembershipCacheForTests(): void {
        this.entries.clear();
    }
}

export function readDeviceMemberships(
    ...args: Parameters<DeviceMembershipCache['readDeviceMemberships']>
): ReturnType<DeviceMembershipCache['readDeviceMemberships']> {
    return readyDeviceMembershipCache().readDeviceMemberships(...args);
}

export function __resetDeviceMembershipCacheForTests(): void {
    readyDeviceMembershipCache().__resetDeviceMembershipCacheForTests();
}
