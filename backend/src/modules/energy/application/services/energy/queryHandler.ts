/** Takes a minimal SenderCapabilities so tests pass a fake without the Component graph */

import {
    ENERGY_LIMITS,
    ENERGY_QUERY_PARAMS_SCHEMA,
    type EnergyBucket,
    type EnergyHistoryCompleteness,
    type EnergyQueryParams,
    type EnergyQueryResponse,
    type EnergyQueryRow,
    type EnergyQueryTag
} from '@contracts/energy';
import {scopeId, scopeKind} from '@contracts/fleet';
import {Injectable} from '@nestjs/common';
import {bucketUsesRollup, ENERGY_TABLE_TAGS} from '@platform/config/energy';
// Direct from leaf — config/index.ts barrel breaks tests that DI a fake repo.
import {tuning} from '@platform/config/tuning';
import {EnergyQuerySteps} from '@platform/observability/services/energyQueryMetrics';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {MAX_RANGE, parseDateRange} from '@platform/rpc/utils/validation';
import {DomainError} from '@platform/shared/errors/domainError';
import {isValidTimezone} from '@platform/shared/services/isoData';

import {requireScopeRead} from '../../../../identity-access/application/services/authz/evaluator/scopeRead';
import {readVirtualDeviceRoleHistory} from '../../../../virtual-devices/adapters/repositories/virtualDevice/historyRepository';
import {
    loadVirtualEnergyHistorySources,
    type VirtualEnergySource,
    type VirtualSourceOrganization,
    virtualEnergyCounterValueKWh
} from '../../../../virtual-devices/application/services/virtualDevice/energySources';
import {filterReadableVirtualSourceMap} from '../../../../virtual-devices/application/services/virtualDevice/sourceAccessPolicy';
import {
    DEVICE_POWER_DOMAIN,
    DEVICE_POWER_TAG_PAIRS,
    devicePowerTags
} from '../../utils/energy/devicePower.utils';
import {
    aggregateEnergyRows,
    assertQueryModifiers,
    canReadDashboardCollection,
    clipToGeneration,
    compareEnergyRows,
    componentChannel,
    isCustomDevice,
    isEnergyPhase,
    NO_GAP_TRACKING,
    pagedResponse,
    rangeKey,
    scale,
    toIso
} from '../../utils/energyQueryHandler.util';
import {pricingReadTags} from '../../utils/energyQueryPricing.util';
import {
    boundIncompleteRanges,
    noIncompleteRanges,
    publicIncompleteRanges,
    rangeMatchesTags,
    readOpenRangesToFilter,
    readsEmTag,
    tagRuleKeepsAll
} from '../ports/reportCompleteness.slot';
import {CostDayRead, storePricesCall} from './costDayRead';
import {EnergyTotalsRead} from './energyTotalsRead';
import {countSkipped, QueryCache} from './queryCache';
import {assertEnergyQueryPricingRequest} from './queryPricing';

import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {SenderCapabilities} from '../../../public/types/energy.query.types';
import type {BoundedIncompleteRanges} from '../../../public/types/energy.reportCompleteness.types';
import type {EnergyStatsRow} from '../../../public/types/energy.statsRow.types';
import type {
    EnergyCacheSkip,
    KeepableWindow
} from '../../types/energyQueryCache.types';
import type {
    ScopeSelector,
    ScopeSource
} from '../../types/energyQueryHandler.types';
import type {
    GapScope,
    GapTracking,
    SourceGeneration
} from '../../types/energyQueryHandlerEnergy.types';
import type {EnergyQueryPricingDeps} from '../../types/energyQueryPricing.types';
import type {
    EmIncompleteRange,
    Energy15minByChannelRow,
    ReportStatsOpts
} from '../../types/energyRepository.types';

const ENERGY_QUERY_ROW_LIMIT = tuning.energy.queryRowLimit;

export interface EnergyVirtualHistoryDeps {
    loadSources: typeof loadVirtualEnergyHistorySources;
    readRoleHistory: typeof readVirtualDeviceRoleHistory;
}

const defaultVirtualHistoryDeps: EnergyVirtualHistoryDeps = {
    loadSources: loadVirtualEnergyHistorySources,
    readRoleHistory: readVirtualDeviceRoleHistory
};

// --- Sender contract --------------------------------------------------

// Declared in public/types; handed on for the importers of this file.
export type {SenderCapabilities};

export function senderCanCrossOrganizations(
    sender: Pick<SenderCapabilities, 'canCrossOrganizations'>
): boolean {
    return sender.canCrossOrganizations?.() ?? false;
}

// Custom-device bindings are tenant rows: an org-less sender needs cross-tenant rights
export function virtualSourceOrganization(
    organizationId: string | null | undefined,
    sender: Pick<SenderCapabilities, 'canCrossOrganizations'>
): VirtualSourceOrganization {
    if (organizationId) return organizationId;
    if (senderCanCrossOrganizations(sender)) return {crossOrganization: true};
    throw new DomainError('OrgScopeRequired');
}

interface CheckedEnergyQuery {
    validated: EnergyQueryParams;
    energyTags: string[];
    from: Date;
    to: Date;
    bucket: EnergyBucket;
}

interface EnergyQueryRun {
    request: CheckedEnergyQuery;
    scope: GapScope;
    sources: ReadonlyMap<number, readonly VirtualEnergySource[]>;
    sender: SenderCapabilities;
    repo: EnergyRepository;
    pricingDeps: EnergyQueryPricingDeps;
    virtualDeps: EnergyVirtualHistoryDeps;
    steps: EnergyQuerySteps;
}

// Prices, raw buckets and projected samples change through writers no energy revision follows.
function keptWindow(
    query: EnergyQueryRun,
    settled: () => Promise<boolean>
): KeepableWindow | EnergyCacheSkip {
    const {validated, energyTags, bucket, to} = query.request;
    const organizationId = query.sender.getOrganizationId();
    if (!organizationId) return 'no_org';
    if (senderCanCrossOrganizations(query.sender)) return 'cross_org';
    if (validated.pricing) return 'priced';
    if (energyTags.length === 0) return 'no_energy_tag';
    if (!bucketUsesRollup(bucket)) return 'raw_bucket';
    if (readsProjectedSamples(query.sources)) return 'projected_samples';
    return {organizationId, to, settled};
}

// Materialized and derived roles read device.virtual_device_projected_sample; a linked or live-only one reads the source's energy rows or nothing.
function readsProjectedSamples(
    sources: ReadonlyMap<number, readonly VirtualEnergySource[]>
): boolean {
    return [...sources.values()].some((roles) =>
        roles.some((role) =>
            [role, ...(role.historySources ?? [])].some(
                (binding) =>
                    binding.mode !== 'linked' && binding.mode !== 'live_only'
            )
        )
    );
}

interface ReadSourcesParams {
    request: CheckedEnergyQuery;
    scope: GapScope;
    sender: SenderCapabilities;
    virtualDeps: EnergyVirtualHistoryDeps;
    steps: EnergyQuerySteps;
}

// The custom devices' readable sources, read once per call: the key and the answer both use them.
async function readSources({
    request,
    scope,
    sender,
    virtualDeps,
    steps
}: ReadSourcesParams): Promise<Map<number, VirtualEnergySource[]>> {
    if (
        request.energyTags.length === 0 ||
        !scope.internalIds.some((id) => isCustomDevice(scope, id))
    ) {
        return new Map();
    }
    const read = steps.start('read');
    try {
        return await readableEnergySources(
            scope,
            {from: request.from, to: request.to},
            sender,
            virtualDeps
        );
    } finally {
        read();
    }
}

// Settled: nothing queued or open in the window, no gap its tags read, for the scope and every source a custom device reads.
function windowSettled({
    request,
    scope,
    sources,
    repo
}: EnergyQueryRun): Promise<boolean> {
    const {from, to, energyTags} = request;
    const sourceIds = [...sources.values()].flatMap((roles) =>
        roles.flatMap((role) => [
            role.sourceDeviceListId,
            ...(role.historySources ?? []).map((g) => g.deviceListId)
        ])
    );
    return repo.queryEnergyWindowSettled({
        internalIds: [...new Set([...scope.internalIds, ...sourceIds])],
        from,
        to,
        tags: energyTags,
        readsEm: readsEmTag(energyTags),
        anyTag: tagRuleKeepsAll(energyTags)
    });
}

// Every refusal a request earns before its scope is read.
function checkEnergyQuery(
    params: unknown,
    sender: SenderCapabilities
): CheckedEnergyQuery {
    const validated = validateOrThrow<EnergyQueryParams>(
        params,
        ENERGY_QUERY_PARAMS_SCHEMA
    );

    // Mutual exclusion: the schema can't express it with Draft 7.
    if (validated.scope !== undefined && validated.devices !== undefined) {
        throw DomainError.invalidParams(
            'scope and devices are mutually exclusive'
        );
    }
    assertQueryModifiers(validated);
    if (
        validated.timezone !== undefined &&
        !isValidTimezone(validated.timezone)
    ) {
        throw DomainError.invalidParams('invalid timezone');
    }

    const energyTags = validated.tags;
    const unknownTags = energyTags.filter((tag) => !ENERGY_TABLE_TAGS.has(tag));
    if (unknownTags.length > 0) {
        throw RpcError.InvalidParams(
            `unknown tag(s): ${unknownTags.join(', ')}`
        );
    }

    const maxRangeMs = MAX_RANGE.YEAR;
    const {from, to} = parseDateRange(validated.from, validated.to, maxRangeMs);
    if (validated.pricing) {
        assertEnergyQueryPricingRequest(validated, sender);
    }
    const bucket: EnergyBucket = validated.bucket ?? '1 day';
    return {validated, energyTags, from, to, bucket};
}

/** What QueryHandler offers its takers. */
interface QueryHandlerContract
    extends Pick<QueryHandler, 'handleEnergyQuery'> {}

@Injectable()
export class QueryHandler implements QueryHandlerContract {
    public constructor(
        private readonly costDayRead: CostDayRead,
        private readonly energyTotalsRead: EnergyTotalsRead,
        private readonly queryCache: QueryCache
    ) {}

    public async handleEnergyQuery(
        params: unknown,
        sender: SenderCapabilities,
        repo: EnergyRepository,
        pricingDeps: EnergyQueryPricingDeps = {},
        virtualDeps: EnergyVirtualHistoryDeps = defaultVirtualHistoryDeps
    ): Promise<EnergyQueryResponse> {
        const steps = new EnergyQuerySteps();
        try {
            const request = checkEnergyQuery(params, sender);
            const authorized = steps.start('authorize');
            const scope = await resolveScope(sender, request.validated, repo);
            authorized();
            const query = {
                request,
                scope,
                sources: await readSources({
                    request,
                    scope,
                    sender,
                    virtualDeps,
                    steps
                }),
                sender,
                repo,
                pricingDeps,
                virtualDeps,
                steps
            };
            // Injected readers change the answer, so only the production ones share it.
            if (
                Object.keys(pricingDeps).length > 0 ||
                virtualDeps !== defaultVirtualHistoryDeps
            ) {
                countSkipped('injected_readers');
                return await this.answerEnergyQuery(query);
            }
            // Stopped once the Redis lookup misses; a shared or kept answer leaves it to record(), so the wait counts.
            const cached = steps.start('cache');
            const settled = () => {
                cached();
                const read = steps.start('read');
                return windowSettled(query).finally(read);
            };
            return await this.queryCache.shareEnergyAnswer(
                {
                    reader: repo,
                    identity: {
                        organizationId: sender.getOrganizationId() ?? null,
                        crossOrganization: senderCanCrossOrganizations(sender),
                        devices: scope.internalIds.map((id) => [
                            id,
                            scope.idMap[id]
                        ]),
                        request: {
                            ...request.validated,
                            scope: null,
                            devices: null,
                            from: request.from.getTime(),
                            to: request.to.getTime()
                        },
                        ...(request.validated.timezone
                            ? {calendarBuckets: true}
                            : {}),
                        // The readable bindings behind each custom device: a changed binding or right is a new key.
                        sources: [...query.sources]
                    },
                    keep: keptWindow(query, settled)
                },
                () => {
                    cached();
                    return this.answerEnergyQuery(query);
                }
            );
        } finally {
            steps.record();
        }
    }

    private async answerEnergyQuery({
        request,
        scope,
        sources,
        sender,
        repo,
        pricingDeps,
        virtualDeps,
        steps
    }: EnergyQueryRun): Promise<EnergyQueryResponse> {
        const {validated, energyTags, from, to, bucket} = request;
        // No default filter: each domain is its own row so nothing hides and AC/DC never mix
        const commodity = validated.commodity;
        const electricalSource = validated.electricalSource;
        const perDevice = validated.perDevice ?? true;
        const perPhase = validated.perPhase ?? false;
        const paginated = validated.limit !== undefined;
        const limit = validated.limit ?? ENERGY_QUERY_ROW_LIMIT;
        const offset = validated.offset ?? 0;

        let pricingRows: readonly Energy15minByChannelRow[] | undefined;
        const withPricing = async (
            response: EnergyQueryResponse
        ): Promise<EnergyQueryResponse> => {
            if (!validated.pricing) return response;
            return {
                ...response,
                pricing: await this.costDayRead.priceEnergyQueryFromStore(
                    validated,
                    sender,
                    repo,
                    scope,
                    pricingRows
                        ? {...pricingDeps, measuredRows: pricingRows, steps}
                        : {...pricingDeps, steps}
                )
            };
        };
        if (scope.internalIds.length === 0) {
            return withPricing(
                emptyResponse({from, to, bucket, limit, offset})
            );
        }

        const startMs = Date.now();
        // Every read of the answer, gaps included; parallel reads share this one span.
        const readDone = steps.start('read');
        // Without custom-device sources the totals read the pricing scope, so one read serves both; stored days need no such read.
        const readStats =
            validated.pricing &&
            sources.size === 0 &&
            !storePricesCall(validated, pricingDeps)
                ? async (opts: ReportStatsOpts) => {
                      const read =
                          await repo.queryEnergyStatsWith15minByChannel(
                              opts,
                              pricingReadTags(validated)
                          );
                      pricingRows = read.byChannel;
                      return read.stats;
                  }
                : (opts: ReportStatsOpts) =>
                      this.energyTotalsRead.readEnergyStats(repo, opts);
        const generations = sourceGenerations(sources, energyTags, {from, to});
        const readGaps = async () => {
            const tracking =
                energyTags.length > 0
                    ? await readGapTracking(repo, scope, generations)
                    : NO_GAP_TRACKING;
            const gaps = await scopeIncompleteRanges(repo, {
                scope,
                generations,
                tracking,
                tags: energyTags,
                from,
                to
            });
            return {tracking, gaps};
        };
        // A summary-only call reads no energy rows: its pricing reads the price rows, and its gaps are the full answer's; the two run at once.
        if (validated.pricing?.summaryOnly) {
            const [{gaps}, priced] = await Promise.all([
                readGaps().finally(readDone),
                withPricing(emptyResponse({from, to, bucket, limit, offset}))
            ]);
            return {...priced, ...gaps};
        }
        const {tracking, gaps} = await readGaps();
        const marked = (rows: EnergyQueryRow[]): EnergyQueryRow[] =>
            rows.map((row) => ({
                ...row,
                completeness: rowCompleteness(row, tracking)
            }));

        const hasVirtualDevices = scope.internalIds.some((id) =>
            scope.idMap[id]?.startsWith('vdev_')
        );
        // Aliases can remove and combine rows, so materialize the bounded result before paging
        const dbLimit = hasVirtualDevices
            ? paginated
                ? Math.min(ENERGY_QUERY_ROW_LIMIT + 1, offset + limit + 1)
                : ENERGY_QUERY_ROW_LIMIT + 1
            : paginated
              ? limit + 1
              : ENERGY_QUERY_ROW_LIMIT + 1;
        const dbOffset = hasVirtualDevices ? 0 : offset;
        const page = await queryEnergyRows({
            repo,
            scope,
            from,
            to,
            tags: energyTags,
            bucketOptions: {
                bucket,
                timezone: bucket === '1 day' ? validated.timezone : undefined
            },
            commodity,
            electricalSource,
            perDevice,
            perPhase,
            organizationId: sender.getOrganizationId(),
            sources,
            page: {limit: dbLimit, offset: dbOffset},
            virtualDeps,
            readStats
        });
        const executionMs = Date.now() - startMs;
        readDone();
        if (page.length > ENERGY_QUERY_ROW_LIMIT) {
            throw rowsExceeded(page.length);
        }
        const serialized = steps.start('serialize');
        const pageStart = hasVirtualDevices ? offset : 0;
        const pageEnd = paginated
            ? Math.min(page.length, pageStart + limit)
            : page.length;
        const has_more = paginated && pageEnd < page.length;
        const items = page.slice(pageStart, pageEnd);
        const response = pagedResponse(marked(items), {
            limit,
            offset,
            has_more,
            from,
            to,
            bucket,
            executionMs,
            gaps
        });
        serialized();
        return withPricing(response);
    }
}

function rowsExceeded(rowCount: number): DomainError {
    return new DomainError('ValidationFailed', {
        message: `Result too large (${rowCount} rows). Use a coarser bucket or shorter range.`,
        field: 'range',
        details: {rowCount, limit: ENERGY_QUERY_ROW_LIMIT}
    });
}

export async function resolveScope(
    sender: SenderCapabilities,
    validated: ScopeSelector,
    repo: ScopeSource
): Promise<{
    internalIds: readonly number[];
    idMap: Readonly<Record<number, string>>;
}> {
    if (validated.scope !== undefined) {
        const senderOrg = sender.getOrganizationId();
        if (!senderOrg) throw RpcError.Unauthorized();
        await requireScopeRead(sender, validated.scope, senderOrg, {
            resolve: (orgId, kind, id) =>
                repo.resolveScopeShellyIDs({
                    orgId,
                    scopeKind: kind,
                    scopeId: id
                })
        });
        // Narrow through filterAccessibleDevices so overlapping groups leak no unreadable members
        if (typeof validated.scope.groupId === 'number') {
            const {internalIds, idMap} = await repo.resolveGroupDevices(
                validated.scope.groupId,
                senderOrg
            );
            if (senderCanCrossOrganizations(sender)) {
                return {internalIds, idMap};
            }
            const accessible = await sender.filterAccessibleDevices(
                Object.values(idMap)
            );
            const filteredIds: number[] = [];
            const filteredMap: Record<number, string> = {};
            for (const intId of internalIds) {
                const sid = idMap[intId];
                if (accessible.has(sid)) {
                    filteredIds.push(intId);
                    filteredMap[intId] = sid;
                }
            }
            return {internalIds: filteredIds, idMap: filteredMap};
        }
        const shellyIDs = await repo.resolveScopeShellyIDs({
            orgId: senderOrg,
            scopeKind: scopeKind(validated.scope),
            scopeId: scopeId(validated.scope)
        });
        if (!shellyIDs.length) return {internalIds: [], idMap: {}};
        // Global provider support bypasses only the tenant boundary; tenant admins keep org filter
        const accessible = senderCanCrossOrganizations(sender)
            ? new Set(shellyIDs)
            : await sender.filterAccessibleDevices(shellyIDs);
        const allowed = shellyIDs.filter((id) => accessible.has(id));
        if (!allowed.length) return {internalIds: [], idMap: {}};
        return repo.resolveDevices(allowed);
    }

    if (validated.devices !== undefined) {
        const accessible = await sender.filterAccessibleDevices(
            validated.devices
        );
        const allowed = validated.devices.filter((id) => accessible.has(id));
        if (allowed.length === 0) {
            throw new DomainError('PermissionDenied');
        }
        return repo.resolveDevices(allowed);
    }

    // Tenant history comes from PostgreSQL so offline devices remain queryable
    const canCrossOrganizations = senderCanCrossOrganizations(sender);
    if (canCrossOrganizations) return repo.resolveFleetDevices();

    if (!canReadDashboardCollection(sender)) {
        throw new DomainError('PermissionDenied');
    }
    const senderOrg = sender.getOrganizationId();
    if (!senderOrg) throw RpcError.Unauthorized();

    const shellyIDs = await repo.resolveScopeShellyIDs({
        orgId: senderOrg,
        scopeKind: 'fleet',
        scopeId: null
    });
    if (!shellyIDs.length) return {internalIds: [], idMap: {}};
    const accessible = await sender.filterAccessibleDevices(shellyIDs);
    const allowed = shellyIDs.filter((id) => accessible.has(id));
    if (!allowed.length) return {internalIds: [], idMap: {}};
    return repo.resolveDevices(allowed);
}

interface EmptyResponseParams {
    from: Date;
    to: Date;
    bucket: EnergyBucket;
    limit: number;
    offset: number;
}

function emptyResponse({
    from,
    to,
    bucket,
    limit,
    offset
}: EmptyResponseParams): EnergyQueryResponse {
    return {
        items: [],
        total: 0,
        limit,
        offset,
        has_more: false,
        meta: {
            from: from.toISOString(),
            to: to.toISOString(),
            bucket,
            executionMs: 0
        },
        ...noIncompleteRanges()
    };
}

// The custom devices' source roles the caller may read; an unreadable one has none.
async function readableEnergySources(
    scope: {
        internalIds: readonly number[];
        idMap: Readonly<Record<number, string>>;
    },
    window: {from: Date; to: Date},
    sender: SenderCapabilities,
    virtualDeps: EnergyVirtualHistoryDeps
): Promise<Map<number, VirtualEnergySource[]>> {
    const virtualIds = scope.internalIds.filter((id) =>
        scope.idMap[id]?.startsWith('vdev_')
    );
    const loaded =
        virtualIds.length > 0
            ? await virtualDeps.loadSources(
                  virtualSourceOrganization(sender.getOrganizationId(), sender),
                  virtualIds
              )
            : new Map<number, VirtualEnergySource[]>();
    return filterReadableVirtualSourceMap<VirtualEnergySource>(
        sender,
        loaded,
        window
    );
}

/** A gap and the row device it makes partial: itself, or the custom device it feeds. */
interface ScopeGap {
    owner: number;
    range: EmIncompleteRange;
}

// Every binding generation in the window counts toward the total, so each one's gaps do too.
function sourceGenerations(
    sources: ReadonlyMap<number, readonly VirtualEnergySource[]>,
    tags: readonly string[],
    window: {from: Date; to: Date}
): SourceGeneration[] {
    return [...sources]
        .flatMap(([owner, roles]) =>
            roles
                .filter((role) => tags.includes(role.tag))
                .flatMap((role): SourceGeneration[] =>
                    role.historySources?.length
                        ? role.historySources.map((segment) => ({
                              owner,
                              device: segment.deviceListId,
                              externalId: segment.externalId,
                              channel: segment.channel,
                              fromMs: Date.parse(segment.effectiveFrom),
                              toMs: segment.effectiveTo
                                  ? Date.parse(segment.effectiveTo)
                                  : Number.POSITIVE_INFINITY
                          }))
                        : [
                              {
                                  owner,
                                  device: role.sourceDeviceListId,
                                  externalId: role.sourceExternalId,
                                  channel: role.channel,
                                  fromMs: Number.NEGATIVE_INFINITY,
                                  toMs: Number.POSITIVE_INFINITY
                              }
                          ]
                )
        )
        .filter(
            (g) =>
                g.fromMs < window.to.getTime() && g.toMs > window.from.getTime()
        );
}

// A scope device keeps all its gaps; a source gap counts only on its generation's point and time.
function scopeGaps(
    ranges: readonly EmIncompleteRange[],
    read: {
        scope: GapScope;
        generations: readonly SourceGeneration[];
        tags: readonly string[];
    }
): ScopeGap[] {
    const inScope = new Set(read.scope.internalIds);
    const kept = ranges.filter((range) => rangeMatchesTags(range, read.tags));
    const sourceGaps = new Map<string, ScopeGap>();
    for (const range of kept) {
        if (inScope.has(range.device)) continue;
        for (const generation of read.generations) {
            const clipped = clipToGeneration(range, generation);
            if (!clipped) continue;
            sourceGaps.set(`${generation.owner}|${rangeKey(clipped)}`, {
                owner: generation.owner,
                range: clipped
            });
        }
    }
    return [
        ...kept
            .filter((range) => inScope.has(range.device))
            .map((range) => ({owner: range.device, range})),
        ...sourceGaps.values()
    ];
}

// Only synced EM meter channels have their gaps checked; any other source (PM, plug, sensor, live-only) is untracked.
async function readGapTracking(
    repo: Pick<EnergyRepository, 'queryEmTrackedChannels'>,
    scope: GapScope,
    generations: readonly SourceGeneration[]
): Promise<GapTracking> {
    const physical = scope.internalIds.filter(
        (id) => !isCustomDevice(scope, id)
    );
    const tracked = await repo.queryEmTrackedChannels([
        ...new Set([...physical, ...generations.map((g) => g.device)])
    ]);
    const channels = new Set(tracked.map((c) => `${c.device}|${c.channel}`));
    const devices = [...new Set(tracked.map((c) => c.device))];
    const trackedDevices = new Set(devices);
    const untracked = new Set(physical.filter((id) => !trackedDevices.has(id)));
    for (const owner of scope.internalIds.filter((id) =>
        isCustomDevice(scope, id)
    )) {
        const own = generations.filter((g) => g.owner === owner);
        if (
            own.length === 0 ||
            own.some((g) => !channels.has(`${g.device}|${g.channel}`))
        ) {
            untracked.add(owner);
        }
    }
    return {channels, devices, untracked};
}

// A row is tracked only when every source behind it is; a sensor tag never is.
function rowCompleteness(
    row: EnergyQueryRow,
    tracking: GapTracking
): EnergyHistoryCompleteness {
    if (!ENERGY_TABLE_TAGS.has(row.tag)) return 'untracked';
    const untracked =
        row.device === 0
            ? tracking.untracked.size > 0
            : tracking.untracked.has(row.device);
    return untracked ? 'untracked' : 'tracked';
}

// One read per call, never per bucket; a custom device's gaps sit on its source points.
async function scopeIncompleteRanges(
    repo: Pick<
        EnergyRepository,
        'queryEmIncompleteRanges' | 'queryEmIncompleteRangesForTags'
    >,
    read: {
        scope: GapScope;
        generations: readonly SourceGeneration[];
        tracking: GapTracking;
        tags: readonly string[];
        from: Date;
        to: Date;
    }
): Promise<BoundedIncompleteRanges> {
    const ids = read.tracking.devices;
    if (ids.length === 0) return noIncompleteRanges();
    // Without source generations every range is a scope range, so SQL applies the tag rule and sends one page.
    if (read.generations.length === 0) {
        const page = await repo.queryEmIncompleteRangesForTags({
            internalIds: ids,
            from: read.from,
            to: read.to,
            tags: read.tags,
            readsEm: readsEmTag(read.tags),
            limit: ENERGY_LIMITS.maxIncompleteRanges
        });
        return boundIncompleteRanges(
            publicIncompleteRanges(page.ranges, read.scope.idMap),
            page.totalCount
        );
    }
    const gaps = scopeGaps(
        await readOpenRangesToFilter(repo, {...read, ids}),
        read
    );
    const unique = new Map(gaps.map((gap) => [rangeKey(gap.range), gap.range]));
    return boundIncompleteRanges(
        publicIncompleteRanges([...unique.values()], {
            ...Object.fromEntries(
                read.generations.map((g) => [g.device, g.externalId])
            ),
            ...read.scope.idMap
        })
    );
}

/** What an export needs to mark its rows: the tags, source generations and untracked row devices. */
interface ExportGapSources {
    tags: readonly string[];
    generations: readonly SourceGeneration[];
    trackedDevices: readonly number[];
    untrackedOwners: readonly number[];
}

/** One read of the sources and tracked channels for a whole export. */
export async function readExportGapSources(
    repo: Pick<EnergyRepository, 'queryEmTrackedChannels'>,
    sender: SenderCapabilities,
    read: {scope: GapScope; tags: readonly string[]; from: Date; to: Date},
    virtualDeps: EnergyVirtualHistoryDeps = defaultVirtualHistoryDeps
): Promise<ExportGapSources> {
    const sources = await readableEnergySources(
        read.scope,
        read,
        sender,
        virtualDeps
    );
    const generations = sourceGenerations(sources, read.tags, read);
    const tracking = await readGapTracking(repo, read.scope, generations);
    const inScope = new Set(read.scope.internalIds);
    return {
        tags: read.tags,
        // A source that is itself in scope keeps its own gaps, so it needs no generation.
        generations: generations.filter((g) => !inScope.has(g.device)),
        trackedDevices: tracking.devices,
        untrackedOwners: [...tracking.untracked]
    };
}

/** Every gap a row-by-row export marks, read once in full for the whole export. */
export async function readExportGaps(
    repo: Pick<EnergyRepository, 'queryEmIncompleteRanges'>,
    read: {scope: GapScope; from: Date; to: Date},
    sources: ExportGapSources
): Promise<ScopeGap[]> {
    if (sources.trackedDevices.length === 0) return [];
    const all = await repo.queryEmIncompleteRanges(
        sources.trackedDevices,
        read.from,
        read.to,
        null
    );
    return scopeGaps(all.ranges, {...read, ...sources});
}

interface QueryEnergyRowsParams {
    repo: EnergyRepository;
    scope: {
        internalIds: readonly number[];
        idMap: Readonly<Record<number, string>>;
    };
    from: Date;
    to: Date;
    tags: string[];
    bucketOptions: Pick<ReportStatsOpts, 'bucket' | 'timezone'>;
    commodity: EnergyQueryParams['commodity'];
    electricalSource: EnergyQueryParams['electricalSource'];
    perDevice: boolean;
    perPhase: boolean;
    organizationId: string | undefined;
    sources: ReadonlyMap<number, readonly VirtualEnergySource[]>;
    page: {limit: number; offset: number};
    virtualDeps: EnergyVirtualHistoryDeps;
    readStats: (opts: ReportStatsOpts) => Promise<EnergyStatsRow[]>;
}

async function queryEnergyRows({
    repo,
    scope,
    from,
    to,
    tags,
    bucketOptions,
    commodity,
    electricalSource,
    perDevice,
    perPhase,
    organizationId,
    sources,
    page,
    virtualDeps,
    readStats
}: QueryEnergyRowsParams): Promise<EnergyQueryRow[]> {
    const {bucket, timezone} = bucketOptions;
    const virtualIds = scope.internalIds.filter((id) =>
        scope.idMap[id]?.startsWith('vdev_')
    );
    const hasVirtualSources = sources.size > 0;
    // The DB omits the source channels a custom device represents, so each reading counts once
    const aliasOwners = [...sources]
        .filter(([, roles]) => roles.length > 0)
        .map(([virtualId]) => virtualId);
    const baseOpts = {
        internalIds: [
            ...scope.internalIds.filter((id) => !sources.has(id)),
            ...aliasOwners
        ],
        from,
        to,
        tags,
        bucket,
        ...(timezone ? {timezone} : {}),
        commodity,
        electricalSource,
        // Keep device attribution so custom-device rows join physical rows before a device sum
        perDevice: hasVirtualSources ? true : perDevice
    };
    const initialLimit = hasVirtualSources ? page.limit : page.limit;
    const initialOffset = hasVirtualSources ? 0 : page.offset;
    // Per-phase callers want per-phase numbers, so only the device-total branch routes
    const ladderTags = perPhase
        ? []
        : devicePowerTags({tags, bucket, commodity, electricalSource});
    const toRow = (r: {
        bucket: string | Date;
        device: number;
        tag: string;
        domain?: string;
        agg_value: number;
    }): EnergyQueryRow => ({
        bucket: toIso(r.bucket),
        device: r.device,
        shellyID: scope.idMap[r.device] ?? null,
        tag: r.tag as EnergyQueryTag,
        domain: r.domain ?? 'unspecified',
        value: scale(r.tag, r.agg_value)
    });
    /** Value swap only: rows, count and order stay as paged, so limit/offset/has_more hold */
    const swapDeviceTotals = async (
        rows: EnergyQueryRow[]
    ): Promise<EnergyQueryRow[]> => {
        const isLadderRow = (row: EnergyQueryRow): boolean =>
            row.domain === DEVICE_POWER_DOMAIN && ladderTags.includes(row.tag);
        const targets = rows.filter(isLadderRow);
        if (targets.length === 0) return rows;
        // Never before `from` (clipped bucket stays clipped); keep `to` so last bucket averages
        const firstBucketMs = Math.min(
            ...targets.map((row) => Date.parse(row.bucket))
        );
        const ladderFrom = new Date(Math.max(from.getTime(), firstBucketMs));
        // Without per-device rows the page carries device 0; custom devices ride along
        const ladderIds = baseOpts.perDevice
            ? [
                  ...new Set([
                      ...targets.map((row) => row.device),
                      ...aliasOwners
                  ])
              ]
            : baseOpts.internalIds;
        const totals = new Map<string, number>();
        await Promise.all(
            ladderTags.map(async (tag) => {
                const ladderRows = await repo.queryDevicePowerAvg({
                    internalIds: ladderIds,
                    from: ladderFrom,
                    to,
                    bucket,
                    ...(timezone ? {timezone} : {}),
                    phaseTag: tag,
                    totalTag: DEVICE_POWER_TAG_PAIRS[tag]
                });
                for (const row of ladderRows) {
                    const watts = Number(row.avg_w);
                    if (!Number.isFinite(watts)) continue;
                    const device = baseOpts.perDevice ? row.device : 0;
                    const key = `${toIso(row.bucket)}|${device}|${tag}`;
                    totals.set(key, (totals.get(key) ?? 0) + watts);
                }
            })
        );
        return rows.map((row) => {
            if (!isLadderRow(row)) return row;
            const total = totals.get(`${row.bucket}|${row.device}|${row.tag}`);
            // A missing ladder row means nothing to total; keep the generic value rather than blank it
            if (total === undefined) return row;
            return {...row, value: scale(row.tag, total)};
        });
    };
    const loadBasePage = async (
        limit: number,
        offset: number
    ): Promise<EnergyQueryRow[]> => {
        const opts = {...baseOpts, limit, offset};
        if (perPhase) {
            const rows = await repo.queryEnergyStatsByPhase(opts);
            return rows.map((r) => ({
                ...toRow(r),
                phase: r.phase
            }));
        }
        const rows = (await readStats(opts)).map(toRow);
        return ladderTags.length > 0 ? swapDeviceTotals(rows) : rows;
    };
    const firstBasePage = await loadBasePage(initialLimit, initialOffset);
    let base = firstBasePage;
    if (virtualIds.length === 0) return base;
    const sourceIdByExternalId = new Map(
        Object.entries(scope.idMap).map(([id, externalId]) => [
            externalId,
            Number(id)
        ])
    );
    const virtualTasks: Array<
        () => Promise<
            {
                row: EnergyQueryRow;
                lineage: string;
            }[]
        >
    > = [];
    for (const virtualId of virtualIds) {
        const externalId = scope.idMap[virtualId];
        for (const source of sources.get(virtualId) ?? []) {
            if (!tags.includes(source.tag)) continue;
            if (
                commodity &&
                source.commodity &&
                commodity !== source.commodity
            ) {
                continue;
            }
            if (
                electricalSource &&
                source.electricalSource &&
                electricalSource !== source.electricalSource
            ) {
                continue;
            }
            virtualTasks.push(async () => {
                const roleOrganizationId =
                    source.organizationId ?? organizationId;
                if (!roleOrganizationId) return [];
                const result = await virtualDeps.readRoleHistory(
                    roleOrganizationId,
                    {
                        externalId,
                        roleKey: source.roleKey,
                        from: from.toISOString(),
                        to: to.toISOString(),
                        bucket: bucket as EnergyBucket,
                        ...(timezone ? {timezone} : {}),
                        ...(commodity ? {commodity} : {}),
                        ...(electricalSource ? {electricalSource} : {}),
                        limit: Math.min(
                            ENERGY_QUERY_ROW_LIMIT + 1,
                            page.offset + page.limit
                        )
                    }
                );
                return result.items.map((point) => {
                    const pointSourceId = sourceIdByExternalId.get(
                        point.source.deviceExternalId
                    );
                    const pointChannel = componentChannel(
                        point.source.componentKey
                    );
                    const pointDomain = point.domain ?? 'unspecified';
                    const pointPhase = point.phase ?? 'z';
                    return {
                        row: {
                            bucket: point.ts,
                            device: virtualId,
                            shellyID: externalId,
                            tag: source.tag as EnergyQueryTag,
                            domain: pointDomain,
                            value:
                                virtualEnergyCounterValueKWh(
                                    source,
                                    point.value
                                ) ?? Number(point.value ?? 0),
                            ...(perPhase && isEnergyPhase(point.phase)
                                ? {phase: point.phase}
                                : {})
                        },
                        lineage: `${perDevice ? `${virtualId}|` : ''}${point.bindingId}|${pointSourceId ?? point.source.deviceExternalId}|${pointChannel}|${source.tag}|${point.ts}|${pointDomain}|${pointPhase}`
                    };
                });
            });
        }
    }
    if (virtualTasks.length === 0) return base;
    const virtual = (
        await Promise.all(virtualTasks.map((task) => task()))
    ).flat();
    let physical = base;
    const uniqueVirtual = new Map<string, EnergyQueryRow>();
    for (const item of virtual) {
        if (!uniqueVirtual.has(item.lineage)) {
            uniqueVirtual.set(item.lineage, item.row);
        }
    }
    const shapeRows = (): EnergyQueryRow[] =>
        aggregateEnergyRows(
            [...physical, ...uniqueVirtual.values()],
            perDevice,
            perPhase
        );
    // Project then aggregate; read the DB cursor on until the page is full, so no rows hide
    let shaped = shapeRows();
    let rawOffset = initialOffset + firstBasePage.length;
    let previousPageLength = firstBasePage.length;
    let previousPageLimit = initialLimit;
    while (
        shaped.length < page.limit &&
        previousPageLength === previousPageLimit
    ) {
        const nextLimit = Math.max(1, page.limit - shaped.length);
        const nextPage = await loadBasePage(nextLimit, rawOffset);
        rawOffset += nextPage.length;
        previousPageLength = nextPage.length;
        previousPageLimit = nextLimit;
        base = nextPage;
        physical = physical.concat(base);
        shaped = shapeRows();
    }
    shaped.sort(compareEnergyRows);
    return shaped;
}
