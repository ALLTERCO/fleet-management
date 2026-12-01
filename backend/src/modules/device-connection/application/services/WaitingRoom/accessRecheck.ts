import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {
    listAccessRevoked,
    type RevokedAccessRow
} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';
import {logTenantEvent} from '@platform/shared/services/logging/tenantLogEvent';
import {runInTenantScope} from '@platform/shared/services/logScope';

import {UNOWNED_ORGANIZATION_KEY} from '../../utils/deviceConnectionAccessRecheck.util';
import {WaitingRoom} from '.';

import type {AccessRecheckDeps} from '../../types/WaitingRoom/deviceConnectionAccessRecheck.types';

// Peer access signals can be lost; re-read changed rows each interval, close held devices

// Rows read per owner group per tick; the rest follow on the next tick.
const PAGE_LIMIT = 500;

// What the Waiting Room answers (held sockets, enforcement) has no default: the caller hands it in.
type WaitingRoomDeps = Pick<
    AccessRecheckDeps,
    'heldOrganizations' | 'holdsDevice' | 'enforce'
>;

interface AccessRecheckOptions {
    intervalMs: number;
    pageLimit?: number;
    deps: WaitingRoomDeps & Partial<AccessRecheckDeps>;
}

interface Cursor {
    afterAt: Date;
    afterId: number;
}

const defaultDeps = {
    now: () => Date.now(),
    listRevoked: listAccessRevoked
};

export class AccessRecheck {
    private readonly logger = getLogger('access-recheck');
    readonly #intervalMs: number;
    readonly #pageLimit: number;
    readonly #deps: AccessRecheckDeps;
    readonly #cursors = new Map<string, Cursor>();
    #lastTickAt: number;
    #timer: NodeJS.Timeout | undefined;
    #ticking = false;

    constructor(options: AccessRecheckOptions) {
        this.#intervalMs = options.intervalMs;
        this.#pageLimit = options.pageLimit ?? PAGE_LIMIT;
        this.#deps = {...defaultDeps, ...options.deps};
        // A restart looks back one interval, so a deny made just before it counts.
        this.#lastTickAt = this.#deps.now();
    }

    start(): void {
        if (this.#timer) return;
        this.#timer = setInterval(
            () => void this.#tickUnlessBusy(),
            this.#intervalMs
        );
        this.#timer.unref();
    }

    stop(): void {
        clearInterval(this.#timer);
        this.#timer = undefined;
    }

    async tick(): Promise<void> {
        const tickAt = this.#deps.now();
        const organizations = this.#deps.heldOrganizations();
        this.#forgetOrganizationsNotHeld(organizations);
        // One organization at a time: a recheck never takes more than one database connection.
        for (const organizationId of organizations) {
            await this.#recheckOrganizationSafely(organizationId, tickAt);
        }
        this.#lastTickAt = tickAt;
    }

    async #tickUnlessBusy(): Promise<void> {
        if (this.#ticking) return;
        this.#ticking = true;
        try {
            await this.tick();
        } catch (err) {
            this.logger.error('device access recheck failed', {err});
        } finally {
            this.#ticking = false;
        }
    }

    // A failed read keeps the organization's position for the next tick.
    async #recheckOrganizationSafely(
        organizationId: string,
        tickAt: number
    ): Promise<void> {
        const tenantId =
            organizationId === UNOWNED_ORGANIZATION_KEY
                ? undefined
                : organizationId;
        await runInTenantScope(tenantId, async () => {
            try {
                await this.#recheckOrganization(organizationId, tickAt);
            } catch (err) {
                this.logger.error(
                    'device access recheck for org=%s failed',
                    organizationId,
                    {err}
                );
                logTenantEvent(
                    this.logger,
                    'error',
                    tenantId,
                    'device_access_recheck_failed',
                    err
                );
            }
        });
    }

    async #recheckOrganization(
        organizationId: string,
        tickAt: number
    ): Promise<void> {
        const cursor =
            this.#cursors.get(organizationId) ??
            this.#lookBackFrom(this.#lastTickAt);
        // Kept as is when the read fails, so a retry misses nothing.
        this.#cursors.set(organizationId, cursor);
        const rows = await this.#deps.listRevoked({
            organizationId,
            afterAt: cursor.afterAt,
            afterId: cursor.afterId,
            limit: this.#pageLimit
        });
        this.#closeHeldDevices(rows);
        this.#cursors.set(organizationId, this.#nextCursor(rows, tickAt));
    }

    #closeHeldDevices(rows: RevokedAccessRow[]): void {
        for (const row of rows) {
            if (!this.#deps.holdsDevice(row.external_id)) continue;
            this.logger.warn(
                'device %s held here after its access changed to %s; closing it now',
                row.external_id,
                row.control_access ?? 'deleted'
            );
            this.#deps.enforce(row.external_id, row.control_access);
        }
    }

    // A full page continues after its last row; a late commit can carry an earlier stamp
    #nextCursor(rows: RevokedAccessRow[], tickAt: number): Cursor {
        const last = rows.at(-1);
        if (last && rows.length >= this.#pageLimit) {
            return {afterAt: last.access_changed_at, afterId: last.id};
        }
        return this.#lookBackFrom(tickAt);
    }

    #lookBackFrom(atMs: number): Cursor {
        return {afterAt: new Date(atMs - this.#intervalMs), afterId: 0};
    }

    #forgetOrganizationsNotHeld(organizations: Set<string>): void {
        for (const organizationId of this.#cursors.keys()) {
            if (!organizations.has(organizationId)) {
                this.#cursors.delete(organizationId);
            }
        }
    }
}

// Owner groups whose rows can decide a socket held here, live or pending.
function heldOrganizationKeys(
    pendingOrganizations: Set<string | null>,
    devicesRegistry: DevicesRegistryFacade,
    devicesEvents: DevicesEventsFacade
): Set<string> {
    const keys = new Set<string>();
    for (const shellyID of devicesRegistry.getAllShellyIDs()) {
        keys.add(
            devicesEvents.getDeviceOrg(shellyID) ?? UNOWNED_ORGANIZATION_KEY
        );
    }
    for (const organizationId of pendingOrganizations) {
        keys.add(organizationId ?? UNOWNED_ORGANIZATION_KEY);
        keys.add(UNOWNED_ORGANIZATION_KEY);
    }
    return keys;
}

/** What the app boot needs from the access recheck worker: start and stop. */
interface AccessRecheckBackgroundWork {
    start(): void;
    stop(): void;
}

// Runs this process's recheck; the app boot starts it at boot and stops it at shutdown.
@Injectable()
export class AccessRecheckWorker implements AccessRecheckBackgroundWork {
    private running: AccessRecheck | null = null;

    public constructor(
        private readonly waitingRoom: WaitingRoom,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade
    ) {}

    public start(): void {
        this.running ??= new AccessRecheck({
            intervalMs: tuning.waitingRoom.accessRecheckMs,
            deps: {
                heldOrganizations: () =>
                    heldOrganizationKeys(
                        this.waitingRoom.pendingDeviceOrganizations(),
                        this.devicesRegistry,
                        this.devicesEvents
                    ),
                holdsDevice: (externalId) =>
                    this.waitingRoom.holdsDeviceSocket(externalId),
                enforce: (externalId, access) =>
                    this.waitingRoom.enforceStoredAccess(
                        externalId,
                        access ?? undefined
                    )
            }
        });
        this.running.start();
    }

    public stop(): void {
        this.running?.stop();
        this.running = null;
    }
}
