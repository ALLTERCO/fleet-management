import {Injectable} from '@nestjs/common';

import {tuning} from '../../../../../platform/config';
import * as Observability from '../../../../../platform/observability/Observability';
import {ObservabilityRecorder} from '../../../../../platform/observability/services/observabilityRecorder.service';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {SingleFlight} from '../../../../../platform/shared/services/singleFlight';

import type {
    ProjectionBindingLoader,
    ProjectionBindings
} from '../../../public/types/virtualDevices.bindings.types';
import type {VirtualEntityBinding} from '../../types/virtualDevice/virtualEntityBinding';

export type {
    ProjectionBindingLoader,
    ProjectionBindings
} from '../../../public/types/virtualDevices.bindings.types';

const ROUTE_CACHE_TTL_MS = 5 * 60_000;
const NO_OWNERS: readonly string[] = Object.freeze([]);
const NO_BINDINGS: readonly VirtualEntityBinding[] = Object.freeze([]);

type OwnersBySource = ReadonlyMap<string, readonly string[]>;

interface BindingIndex {
    version: number;
    ownersBySource: OwnersBySource;
    bindingsByOwner: ReadonlyMap<string, readonly VirtualEntityBinding[]>;
}

// One entry per organization: a binding change drops every source at
// once, so one reload must refill them all instead of one reload per source.
class OrganizationIndexCache<T> {
    readonly #entries = new BoundedMap<string, {version: number; value: T}>({
        maxSize: tuning.virtualDevice.bluRouteCacheMaxGateways,
        ttlMs: ROUTE_CACHE_TTL_MS
    });
    readonly #loads: SingleFlight<string, T>;
    readonly #activeLoads = new Map<string, {invalidated: boolean}>();
    readonly #countsRoutes: boolean;
    private readonly projectionVersion: (organizationId: string) => number;

    // Only the owner index feeds the route-cache counters.
    constructor(
        label: string,
        countsRoutes: boolean,
        projectionVersion: (organizationId: string) => number
    ) {
        this.#loads = new SingleFlight<string, T>(label);
        this.#countsRoutes = countsRoutes;
        this.projectionVersion = projectionVersion;
    }

    #count(
        name:
            | 'virtual_projection_route_cache_hits_total'
            | 'virtual_projection_route_cache_coalesced_total'
            | 'virtual_projection_route_cache_misses_total'
            | 'virtual_projection_route_cache_db_loads_total'
    ): void {
        if (this.#countsRoutes) Observability.incrementCounter(name);
    }

    async get(
        organizationId: string,
        load: (version: number) => Promise<T>
    ): Promise<T> {
        const version = this.projectionVersion(organizationId);
        const cached = this.#entries.get(organizationId);
        if (cached?.version === version) {
            this.#count('virtual_projection_route_cache_hits_total');
            return cached.value;
        }
        this.#count(
            this.#loads.peek(organizationId)
                ? 'virtual_projection_route_cache_coalesced_total'
                : 'virtual_projection_route_cache_misses_total'
        );
        return this.#loads.run(organizationId, async () => {
            const active = {invalidated: false};
            this.#activeLoads.set(organizationId, active);
            this.#count('virtual_projection_route_cache_db_loads_total');
            try {
                const value = await load(version);
                // A load that started before a binding change must not be kept.
                if (!active.invalidated) {
                    this.#entries.set(organizationId, {version, value});
                }
                return value;
            } finally {
                if (this.#activeLoads.get(organizationId) === active) {
                    this.#activeLoads.delete(organizationId);
                }
            }
        });
    }

    forget(organizationId: string): void {
        const active = this.#activeLoads.get(organizationId);
        if (active) active.invalidated = true;
        this.#loads.forget(organizationId);
        this.#entries.delete(organizationId);
    }

    clear(): void {
        this.#entries.clear();
        this.#activeLoads.clear();
    }
}

function buildBindingIndex(
    version: number,
    rows: readonly VirtualEntityBinding[]
): BindingIndex {
    const owners = new Map<string, string[]>();
    const bindingsByOwner = new Map<string, VirtualEntityBinding[]>();
    for (const row of rows) {
        const sourceOwners = owners.get(row.source_external_id) ?? [];
        sourceOwners.push(row.external_id);
        owners.set(row.source_external_id, sourceOwners);
        const ownerRows = bindingsByOwner.get(row.external_id) ?? [];
        ownerRows.push(row);
        bindingsByOwner.set(row.external_id, ownerRows);
    }
    const sortedOwners = new Map(
        [...owners].map(([source, ids]) => [source, [...ids].sort()])
    );
    return {
        version,
        ownersBySource: freezeOwnerIndex(sortedOwners),
        bindingsByOwner: new Map(
            [...bindingsByOwner].map(([owner, ownerRows]) => [
                owner,
                Object.freeze(ownerRows)
            ])
        )
    };
}

function freezeOwnerIndex(index: OwnersBySource): OwnersBySource {
    return new Map(
        [...index].map(([source, owners]) => [
            source,
            Object.freeze([...new Set(owners)])
        ])
    );
}

/** What VirtualProjectionRouteCache offers its takers. */
export interface VirtualProjectionRouteCacheContract
    extends Pick<
        VirtualProjectionRouteCache,
        | 'projectionBindingsForSource'
        | 'organizationHasStoredProjections'
        | 'invalidateVirtualProjectionRoutes'
        | 'resetVirtualProjectionRouteCacheForTests'
    > {}

@Injectable()
export class VirtualProjectionRouteCache
    implements VirtualProjectionRouteCacheContract
{
    private readonly projectionVersionByOrg = new BoundedMap<string, number>({
        maxSize: tuning.virtualDevice.bluRouteCacheMaxGateways
    });

    private readonly bindingIndexes = new OrganizationIndexCache<BindingIndex>(
        'virtual_projection_bindings',
        true,
        (organizationId) => this.projectionVersion(organizationId)
    );

    private readonly storedProjectionFlags =
        new OrganizationIndexCache<boolean>(
            'virtual_projection_stored_flags',
            false,
            (organizationId) => this.projectionVersion(organizationId)
        );

    constructor(
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private projectionVersion(organizationId: string): number {
        return this.projectionVersionByOrg.get(organizationId) ?? 0;
    }

    // The virtual devices that project a source plus all their binding rows, from
    // one versioned read per organization.
    public async projectionBindingsForSource(
        organizationId: string,
        sourceExternalId: string,
        load: ProjectionBindingLoader
    ): Promise<ProjectionBindings> {
        const index = await this.bindingIndexes.get(
            organizationId,
            async (version) =>
                buildBindingIndex(version, await load(organizationId))
        );
        const owners = index.ownersBySource.get(sourceExternalId) ?? NO_OWNERS;
        return {
            version: index.version,
            owners,
            bindings:
                owners.length === 0
                    ? NO_BINDINGS
                    : owners.flatMap(
                          (owner) =>
                              index.bindingsByOwner.get(owner) ?? NO_BINDINGS
                      )
        };
    }

    // Whether an organization has any materialized or derived binding, so a status
    // batch can skip the per-batch binding lookup. Same version and invalidation as
    // the owner index; a missed signal is bounded by the cache TTL.
    public organizationHasStoredProjections(
        organizationId: string,
        load: (organizationId: string) => Promise<boolean>
    ): Promise<boolean> {
        return this.storedProjectionFlags.get(organizationId, () =>
            load(organizationId)
        );
    }

    public invalidateVirtualProjectionRoutes(organizationId: string): void {
        this.projectionVersionByOrg.set(
            organizationId,
            this.projectionVersion(organizationId) + 1
        );
        // A load started before this change must not serve later lookups either.
        this.bindingIndexes.forget(organizationId);
        this.storedProjectionFlags.forget(organizationId);
        this.observabilityRecorder.incrementCounter(
            'virtual_projection_route_cache_invalidations_total'
        );
    }

    public resetVirtualProjectionRouteCacheForTests(): void {
        this.bindingIndexes.clear();
        this.storedProjectionFlags.clear();
    }
}
