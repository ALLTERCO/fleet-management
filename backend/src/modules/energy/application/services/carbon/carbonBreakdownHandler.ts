import {
    CARBON_CALCULATE_BREAKDOWN_PARAMS_SCHEMA,
    type CarbonBreakdownFactorRef,
    type CarbonBreakdownPoint,
    type CarbonBreakdownValue,
    type CarbonCalculateBreakdownParams,
    type CarbonCalculateBreakdownResponse,
    type CarbonCalculateBreakdownWarning,
    type CarbonLocationBreakdown
} from '@contracts/carbon.js';
import {scopeId, scopeKind} from '@contracts/fleet.js';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/index.js';
import {callMethod} from '@platform/database/PostgresProvider.js';
import RpcError from '@platform/rpc/types/RpcError.js';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow.js';
import {MAX_RANGE, parseDateRange} from '@platform/rpc/utils/validation.js';
import {DomainError} from '@platform/shared/errors/domainError';
import {dateInZone} from '@platform/shared/services/localTimeInZone.js';
import {
    localMidnightToUtc,
    shiftMonth
} from '@platform/shared/services/reportPeriod.js';

import {
    resolveLocationShellyIDs,
    resolveScopeShellyIDs
} from '../../../../devices/application/services/scopeResolver.js';
import {requireScopeRead} from '../../../../identity-access/application/services/authz/evaluator/scopeRead.js';
import {resolveLocationIdsForEnergyReport} from '../../../../reports/application/services/report/energyEngineHelpers.js';
import {boundIncompleteRanges} from '../../../../reports/application/services/report/energyReportCompleteness.js';
import {
    type FleetJoinScope,
    resolveQuantityCoverageInterval
} from '../../../../reports/application/services/report/energyReportCost.js';
import {
    buildDepthMap,
    pickDeepestNode,
    type ScopeNode
} from '../../../../reports/application/services/report/energyReportScopeBreakdown.js';
import {assertReportSafety} from '../../../../reports/application/services/report/reportSafety.js';
import {defaultEnergyRepository} from '../../../adapters/repositories/energyRepository.js';
import {EnergyDashboardCarbon} from '../../../public/ports/energy.dashboardCarbon.port.js';
import {
    bucketForTimestamp,
    carbonQuantityMetric,
    chunks,
    constantFactorRef,
    selectStoredFactor,
    storedFactorRef,
    valueFrom
} from '../../utils/energyCarbonBreakdownHandler.util';
import {QueryHandler} from '../energy/queryHandler.js';

import type {
    EnergyQueryParams,
    EnergyQueryResponse
} from '@contracts/energy.js';
import type {ScopeKind} from '@contracts/fleet.js';
import type {Caller} from '@platform/rpc/Caller.js';
import type {SenderCapabilities} from '../../../public/types/energy.query.types.js';
import type {CarbonBreakdownFactorRepository} from '../../types/energyCarbonBreakdownHandler.types';

interface CarbonLocationNode extends ScopeNode {
    countryCode: string | null;
}

export interface CarbonBreakdownDeps {
    queryEnergy(
        params: EnergyQueryParams,
        sender: SenderCapabilities
    ): Promise<
        Pick<
            EnergyQueryResponse,
            'items' | 'incompleteRanges' | 'incompleteRangeCount'
        >
    >;
    listLocations(orgId: string): Promise<CarbonLocationNode[]>;
    resolveLocations(
        orgId: string,
        locationIds: readonly number[]
    ): Promise<Map<number, string[]>>;
    resolveScope(
        orgId: string,
        kind: ScopeKind,
        id: number | null
    ): Promise<string[]>;
    resolveCoverageScope(shellyIDs: readonly string[]): Promise<FleetJoinScope>;
    loadDashboardOverrides(
        dashboardId: number | undefined,
        orgId: string
    ): Promise<{lbmGPerKWh: number | null}>;
    deploymentFactorKgPerKWh: number | null;
}

interface LocationListRow {
    id: number;
    name: string;
    parent_location_id: number | null;
    total_count?: number | string | null;
}

interface BucketAccumulator {
    bucketStart: string;
    bucketEnd: string;
    quantityKWh: number;
    coveredQuantityKWh: number;
    uncoveredQuantityKWh: number;
    coveredImpactKgCO2e: number;
    factorKeys: Set<string>;
}

interface LocationAccumulator {
    locationId: number | null;
    locationName: string;
    region: string;
    buckets: Map<string, BucketAccumulator>;
}

function carbonBucketEnd(
    start: Date,
    granularity: CarbonCalculateBreakdownParams['granularity'],
    timezone: string | undefined
): Date {
    if (granularity === '15 minutes') {
        return new Date(start.getTime() + 15 * 60_000);
    }
    if (granularity === '1 hour') {
        return new Date(start.getTime() + 60 * 60_000);
    }
    const local = dateInZone(start, timezone ?? null);
    if (granularity === '1 month') {
        const next = shiftMonth(local.year, local.month, 1);
        return localMidnightToUtc(
            {year: next.year, month: next.month, day: 1},
            timezone ?? null
        );
    }
    const nextDay = new Date(
        Date.UTC(local.year, local.month - 1, local.day + 1)
    );
    return localMidnightToUtc(
        {
            year: nextDay.getUTCFullYear(),
            month: nextDay.getUTCMonth() + 1,
            day: nextDay.getUTCDate()
        },
        timezone ?? null
    );
}

async function queryRows(
    params: CarbonCalculateBreakdownParams,
    devices: readonly string[],
    bucket: EnergyQueryParams['bucket'],
    sender: SenderCapabilities,
    deps: CarbonBreakdownDeps
): Promise<
    Pick<
        EnergyQueryResponse,
        'items' | 'incompleteRanges' | 'incompleteRangeCount'
    >
> {
    const pages = await Promise.all(
        chunks(devices, 500).map((deviceBatch) =>
            deps.queryEnergy(
                {
                    from: params.from,
                    to: params.to,
                    tags: ['total_act_energy'],
                    commodity: 'electricity',
                    bucket,
                    perDevice: true,
                    devices: deviceBatch,
                    ...(params.timezone === undefined
                        ? {}
                        : {timezone: params.timezone})
                },
                sender
            )
        )
    );
    return {
        items: pages.flatMap((page) => page.items),
        ...boundIncompleteRanges(
            pages.flatMap((page) => page.incompleteRanges),
            pages.reduce((sum, page) => sum + page.incompleteRangeCount, 0)
        )
    };
}

async function resolveDevices(input: {
    params: CarbonCalculateBreakdownParams;
    sender: Caller;
    orgId: string;
    locations: readonly CarbonLocationNode[];
    deps: CarbonBreakdownDeps;
}): Promise<{
    devices: string[];
    candidateLocationIds: number[];
    selectedLocations?: Map<number, string[]>;
}> {
    const {params, sender, orgId, locations, deps} = input;
    const nodesById = new Map(
        locations.map((location) => [location.id, location])
    );
    if (params.locationIds !== undefined) {
        const missing = params.locationIds.filter((id) => !nodesById.has(id));
        if (missing.length > 0) {
            throw DomainError.notFound('location', String(missing[0]));
        }
        const selected = await resolveLocationIdsForEnergyReport(
            params.locationIds,
            sender,
            orgId,
            {resolveLocations: deps.resolveLocations}
        );
        return {
            devices: selected.shellyIDs,
            candidateLocationIds: params.locationIds,
            selectedLocations: selected.byLocation
        };
    }
    await requireScopeRead(sender, params.scope, orgId, {
        resolve: deps.resolveScope,
        requireFullAccess: true
    });
    const devices = [
        ...new Set(
            await deps.resolveScope(
                orgId,
                scopeKind(params.scope),
                scopeId(params.scope)
            )
        )
    ];
    if (devices.length === 0) {
        throw new DomainError('ValidationFailed', {
            field: 'scope',
            message: 'The selected scope must contain at least one device.'
        });
    }
    return {
        devices,
        candidateLocationIds: locations.map((location) => location.id)
    };
}

/** What CarbonBreakdownHandler offers its takers. */
interface CarbonBreakdownHandlerContract
    extends Pick<CarbonBreakdownHandler, 'handleCarbonCalculateBreakdown'> {}

@Injectable()
export class CarbonBreakdownHandler implements CarbonBreakdownHandlerContract {
    private readonly carbonQuantityMetric = carbonQuantityMetric();

    private readonly productionDeps: CarbonBreakdownDeps = {
        queryEnergy: async (params, sender) => {
            return this.queryHandler.handleEnergyQuery(
                params,
                sender,
                await defaultEnergyRepository()
            );
        },
        listLocations: CarbonBreakdownHandler.listOrganizationLocations,
        resolveLocations: resolveLocationShellyIDs,
        resolveScope: resolveScopeShellyIDs,
        async resolveCoverageScope(shellyIDs) {
            const repo = await defaultEnergyRepository();
            const scope = await repo.resolveDevices(shellyIDs);
            return {
                internalIds: scope.internalIds,
                readJoinDates: (internalIds) =>
                    repo.resolveDeviceJoinDates(internalIds)
            };
        },
        loadDashboardOverrides: (dashboardId, orgId) =>
            this.dashboardCarbon.loadDashboardOverrides(dashboardId, orgId),
        deploymentFactorKgPerKWh: tuning.energy.emissionFactorLbmGPerKWh / 1000
    };

    public constructor(
        private readonly queryHandler: QueryHandler,
        private readonly dashboardCarbon: EnergyDashboardCarbon
    ) {}

    public async handleCarbonCalculateBreakdown(
        rawParams: unknown,
        sender: Caller,
        carbonRepo: CarbonBreakdownFactorRepository,
        deps: CarbonBreakdownDeps = this.productionDeps
    ): Promise<CarbonCalculateBreakdownResponse> {
        const params = validateOrThrow<CarbonCalculateBreakdownParams>(
            rawParams,
            CARBON_CALCULATE_BREAKDOWN_PARAMS_SCHEMA
        );
        if (params.scope !== undefined && params.locationIds !== undefined) {
            throw DomainError.invalidParams(
                'scope and locationIds are mutually exclusive'
            );
        }
        const {from, to} = parseDateRange(
            params.from,
            params.to,
            MAX_RANGE.YEAR
        );
        const orgId = sender.getOrganizationId();
        if (!orgId) throw RpcError.Unauthorized();
        const locations = await deps.listLocations(orgId);
        const {devices, candidateLocationIds, selectedLocations} =
            await resolveDevices({
                params,
                sender,
                orgId,
                locations,
                deps
            });
        const reportGranularity = {
            '15 minutes': 'fifteen_minutes',
            '1 hour': 'hour',
            '1 day': 'day',
            '1 month': 'month'
        }[params.granularity];
        assertReportSafety({
            deviceCount: devices.length,
            from,
            to,
            granularity: reportGranularity,
            seriesCount: 1
        });

        const devicesByLocation =
            selectedLocations ??
            (await deps.resolveLocations(orgId, candidateLocationIds));
        const locationsByDevice = new Map<string, number[]>();
        const selectedDevices = new Set(devices);
        for (const [locationId, shellyIDs] of devicesByLocation) {
            for (const shellyID of shellyIDs) {
                if (!selectedDevices.has(shellyID)) continue;
                const ids = locationsByDevice.get(shellyID) ?? [];
                ids.push(locationId);
                locationsByDevice.set(shellyID, ids);
            }
        }
        const depth = buildDepthMap(locations);
        const locationByDevice = new Map(
            devices.map((shellyID) => [
                shellyID,
                pickDeepestNode(locationsByDevice.get(shellyID) ?? [], depth)
            ])
        );

        const display = await queryRows(
            params,
            devices,
            params.granularity,
            sender,
            deps
        );
        const canonical =
            params.granularity === '15 minutes'
                ? display
                : await queryRows(params, devices, '15 minutes', sender, deps);
        const displayRows = display.items;
        const canonicalRows = canonical.items;
        const coverageScope = await deps.resolveCoverageScope(devices);
        const dataCoverage = await resolveQuantityCoverageInterval(
            canonicalRows,
            from,
            to,
            this.carbonQuantityMetric,
            coverageScope
        );
        const warnings: CarbonCalculateBreakdownWarning[] =
            dataCoverage.status === 'partial'
                ? [
                      {
                          code: 'partial_data_coverage',
                          message:
                              `Recorded electricity coverage begins at ${dataCoverage.coveredFrom.toISOString()} ` +
                              `within the requested ${dataCoverage.requestedFrom.toISOString()} through ` +
                              `${dataCoverage.requestedTo.toISOString()} period. The missing pre-enrollment ` +
                              'interval is excluded, not treated as zero.'
                      }
                  ]
                : [];
        const bucketStarts = [
            ...new Set(displayRows.map((row) => row.bucket))
        ].sort((a, b) => a.localeCompare(b));
        const rangeEndMs = new Date(params.to).getTime();
        const bucketEnds = new Map(
            bucketStarts.map((start) => [
                start,
                new Date(
                    Math.min(
                        carbonBucketEnd(
                            new Date(start),
                            params.granularity,
                            params.timezone
                        ).getTime(),
                        rangeEndMs
                    )
                ).toISOString()
            ])
        );

        const nodesById = new Map(
            locations.map((location) => [location.id, location])
        );
        const usedLocationIds = new Set<number | null>();
        for (const row of canonicalRows) {
            if (row.shellyID !== null) {
                usedLocationIds.add(locationByDevice.get(row.shellyID) ?? null);
            }
        }
        const accumulators = new Map<number | null, LocationAccumulator>();
        for (const locationId of usedLocationIds) {
            const location =
                locationId === null ? undefined : nodesById.get(locationId);
            accumulators.set(locationId, {
                locationId,
                locationName: location?.name ?? 'Unassigned',
                region: location?.countryCode?.trim() || 'global',
                buckets: new Map()
            });
        }
        const regions = [
            ...new Set([...accumulators.values()].map((item) => item.region))
        ];
        const [storedFactors, dashboardOverrides] = await Promise.all([
            carbonRepo.listOverlappingFactors(orgId, {
                commodity: 'electricity',
                billedUnit: 'kWh',
                regions,
                accountingBasis: 'location_based',
                emissionsScope: 'scope2',
                from: params.from,
                to: params.to
            }),
            deps.loadDashboardOverrides(params.dashboardId, orgId)
        ]);
        const factorRefs = new Map<string, CarbonBreakdownFactorRef>();
        const dashboardFactor =
            dashboardOverrides.lbmGPerKWh === null
                ? null
                : constantFactorRef({
                      source: 'dashboard_override',
                      region: 'dashboard',
                      factorKgPerUnit: dashboardOverrides.lbmGPerKWh / 1000,
                      sourceReference: `dashboard:${params.dashboardId}`
                  });
        const deploymentFactor =
            deps.deploymentFactorKgPerKWh === null
                ? null
                : constantFactorRef({
                      source: 'deployment_default',
                      region: 'global',
                      factorKgPerUnit: deps.deploymentFactorKgPerKWh,
                      sourceReference:
                          'deployment:energy.emissionFactorLbmGPerKWh'
                  });

        for (const row of canonicalRows) {
            if (row.shellyID === null) continue;
            const locationId = locationByDevice.get(row.shellyID) ?? null;
            const location = accumulators.get(locationId);
            const displayBucket = bucketForTimestamp(row.bucket, bucketStarts);
            const bucketEnd =
                displayBucket === null
                    ? undefined
                    : bucketEnds.get(displayBucket);
            if (!location || displayBucket === null || bucketEnd === undefined)
                continue;
            let bucket = location.buckets.get(displayBucket);
            if (!bucket) {
                bucket = {
                    bucketStart: displayBucket,
                    bucketEnd,
                    quantityKWh: 0,
                    coveredQuantityKWh: 0,
                    uncoveredQuantityKWh: 0,
                    coveredImpactKgCO2e: 0,
                    factorKeys: new Set()
                };
                location.buckets.set(displayBucket, bucket);
            }
            const quantity = Math.max(0, row.value);
            bucket.quantityKWh += quantity;
            const stored = selectStoredFactor(
                storedFactors,
                location.region,
                new Date(row.bucket).getTime()
            );
            const factor =
                dashboardFactor ??
                (stored === null ? null : storedFactorRef(stored)) ??
                deploymentFactor;
            if (factor === null) {
                bucket.uncoveredQuantityKWh += quantity;
                continue;
            }
            factorRefs.set(factor.key, factor);
            bucket.coveredQuantityKWh += quantity;
            bucket.coveredImpactKgCO2e += quantity * factor.factorKgPerUnit;
            bucket.factorKeys.add(factor.key);
        }

        const locationResults = [...accumulators.values()]
            .map<CarbonLocationBreakdown>((location) => {
                const series = [...location.buckets.values()]
                    .sort((a, b) => a.bucketStart.localeCompare(b.bucketStart))
                    .map<CarbonBreakdownPoint>((bucket) => ({
                        bucketStart: bucket.bucketStart,
                        bucketEnd: bucket.bucketEnd,
                        ...valueFrom(bucket)
                    }));
                return {
                    locationId: location.locationId,
                    locationName: location.locationName,
                    region: location.region,
                    ...valueFrom({
                        quantityKWh: series.reduce(
                            (sum, item) => sum + item.quantityKWh,
                            0
                        ),
                        coveredQuantityKWh: series.reduce(
                            (sum, item) => sum + item.coveredQuantityKWh,
                            0
                        ),
                        uncoveredQuantityKWh: series.reduce(
                            (sum, item) => sum + item.uncoveredQuantityKWh,
                            0
                        ),
                        coveredImpactKgCO2e: series.reduce(
                            (sum, item) => sum + item.coveredImpactKgCO2e,
                            0
                        ),
                        factorKeys: series.flatMap((item) => item.factorKeys)
                    }),
                    series
                };
            })
            .sort((a, b) => {
                if (a.locationId === null) return 1;
                if (b.locationId === null) return -1;
                return (
                    a.locationName.localeCompare(b.locationName) ||
                    a.locationId - b.locationId
                );
            });

        const series = bucketStarts
            .map<CarbonBreakdownPoint>((bucketStart) => {
                const points = locationResults.flatMap((location) =>
                    location.series.filter(
                        (point) => point.bucketStart === bucketStart
                    )
                );
                return {
                    bucketStart,
                    bucketEnd: bucketEnds.get(bucketStart) ?? params.to,
                    ...valueFrom({
                        quantityKWh: points.reduce(
                            (sum, item) => sum + item.quantityKWh,
                            0
                        ),
                        coveredQuantityKWh: points.reduce(
                            (sum, item) => sum + item.coveredQuantityKWh,
                            0
                        ),
                        uncoveredQuantityKWh: points.reduce(
                            (sum, item) => sum + item.uncoveredQuantityKWh,
                            0
                        ),
                        coveredImpactKgCO2e: points.reduce(
                            (sum, item) => sum + item.coveredImpactKgCO2e,
                            0
                        ),
                        factorKeys: points.flatMap((item) => item.factorKeys)
                    })
                };
            })
            .filter((point) => point.quantityKWh > 0);
        const factorAggregate = valueFrom({
            quantityKWh: series.reduce(
                (sum, item) => sum + item.quantityKWh,
                0
            ),
            coveredQuantityKWh: series.reduce(
                (sum, item) => sum + item.coveredQuantityKWh,
                0
            ),
            uncoveredQuantityKWh: series.reduce(
                (sum, item) => sum + item.uncoveredQuantityKWh,
                0
            ),
            coveredImpactKgCO2e: series.reduce(
                (sum, item) => sum + item.coveredImpactKgCO2e,
                0
            ),
            factorKeys: series.flatMap((item) => item.factorKeys)
        });
        const aggregate: CarbonBreakdownValue =
            dataCoverage.status === 'partial'
                ? {
                      ...factorAggregate,
                      status:
                          factorAggregate.status === 'unconfigured'
                              ? 'unconfigured'
                              : 'partial',
                      projectImpactKgCO2e: null,
                      scope2KgCO2e: null
                  }
                : factorAggregate;
        return {
            from: params.from,
            to: params.to,
            granularity: params.granularity,
            locationsAdditive: true,
            factorCoverageStatus: factorAggregate.status,
            dataCoverage: {
                basis: 'recorded_quantity_interval',
                status: dataCoverage.status,
                requestedFrom: dataCoverage.requestedFrom.toISOString(),
                requestedTo: dataCoverage.requestedTo.toISOString(),
                coveredFrom: dataCoverage.coveredFrom.toISOString(),
                coveredTo: dataCoverage.coveredTo.toISOString(),
                fraction: dataCoverage.fraction
            },
            warnings,
            factors: [...factorRefs.values()].sort((a, b) =>
                a.key.localeCompare(b.key)
            ),
            series,
            locations: locationResults,
            // Both reads cover the same devices and window; the canonical one is the measured one.
            incompleteRanges: canonical.incompleteRanges,
            incompleteRangeCount: canonical.incompleteRangeCount,
            ...aggregate
        };
    }

    private static async listOrganizationLocations(
        orgId: string
    ): Promise<CarbonLocationNode[]> {
        const pageSize = 1000;
        const rows: LocationListRow[] = [];
        let offset = 0;
        let total = 0;
        do {
            const result = await callMethod('organization.fn_location_list', {
                p_organization_id: orgId,
                p_parent_id: null,
                p_roots_only: false,
                p_limit: pageSize,
                p_offset: offset,
                p_allowed_ids: null,
                p_include_summary: false
            });
            const page = (result?.rows ?? []) as LocationListRow[];
            rows.push(...page);
            total =
                page.length > 0
                    ? Number(page[0]?.total_count ?? rows.length)
                    : rows.length;
            offset += page.length;
        } while (offset < total);
        if (rows.length === 0) return [];
        const effective = await callMethod(
            'organization.fn_location_resolve_effective_many',
            {p_organization_id: orgId, p_ids: rows.map((row) => row.id)}
        );
        const countries = new Map(
            (
                (effective?.rows ?? []) as Array<{
                    id: number;
                    country_code: string | null;
                }>
            ).map((row) => [row.id, row.country_code ?? null])
        );
        return rows.map((row) => ({
            id: row.id,
            name: row.name,
            parentId: row.parent_location_id,
            countryCode: countries.get(row.id) ?? null
        }));
    }
}
