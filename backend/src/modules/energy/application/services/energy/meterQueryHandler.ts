// Energy tags only (power/voltage rejected at meter grain); formulas combine physical rows

import RpcError from '@platform/rpc/types/RpcError';
import {MAX_RANGE, parseDateRange} from '@platform/rpc/utils/validation';
import {DomainError} from '@platform/shared/errors/domainError';

import {requireScopeRead} from '../../../../identity-access/application/services/authz/evaluator/scopeRead';
import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {
    assertFormulaInputsAccessible,
    evaluateFormulaMeters,
    resolveFormulaReferences
} from '../../utils/energyFormulaMeter.util';
import {
    dimensionOf,
    groupMeterRows
} from '../../utils/energyMeterGrouping.util';
import {
    assertBucketSupported,
    assertEnergyTags,
    assertGroupable,
    attachBalancePositions,
    dedupeById,
    deviceIds,
    isFormula,
    meterCompleteness,
    metersOnDevices,
    requireMeterSelector,
    selectMeters,
    toMeterPointSets,
    trackedMeterIds
} from '../../utils/energyMeterQueryHandler.util';
import {
    assertQueryModifiers,
    pagedResponse
} from '../../utils/energyQueryHandler.util';
import {
    boundIncompleteRanges,
    publicIncompleteRanges,
    rangeMatchesTags,
    readOpenRangesToFilter
} from '../ports/reportCompleteness.slot';
import {filterRowsByDeviceAccess} from './deviceAccessFilter';
import {attributeMeterEnergy} from './meterQuery';

import type {
    EnergyIncompleteRange,
    EnergyLogicalMeter,
    EnergyQueryParams,
    EnergyQueryResponse,
    EnergyQueryRow
} from '@contracts/energy';
import type {
    ChannelEnergyRow,
    MeterPointSet
} from '../../types/energyMeterQuery.types';
import type {MeterQueryDeps} from '../../types/energyMeterQueryHandler.types';
import type {ResponseMeta} from '../../types/energyMeterQueryHandlerEnergy.types';

export async function handleEnergyMeterQuery(
    validated: EnergyQueryParams,
    sender: SenderCapabilities,
    deps: MeterQueryDeps
): Promise<EnergyQueryResponse> {
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    assertQueryModifiers(validated);
    const grouped = validated.groupBy !== undefined;
    if (grouped) assertGroupable(validated);

    const bucket = validated.bucket ?? '1 day';
    assertBucketSupported(bucket);
    assertEnergyTags(validated.tags);
    const {from, to} = parseDateRange(
        validated.from,
        validated.to,
        MAX_RANGE.YEAR
    );

    const all = await deps.listMeters(org);
    const meterIds = grouped
        ? await groupedMeterIds(validated, all, sender, deps)
        : requireMeterSelector(validated);
    const selected = selectMeters(all, meterIds);
    const formulaMeters = selected.filter(isFormula);
    const referenced = resolveFormulaReferences(formulaMeters, all);
    // Includes physical meters a formula references so it has real per-bucket inputs
    const physicalMeters = dedupeById([
        ...selected.filter((m) => !isFormula(m)),
        ...referenced
    ]);

    const allowed = await accessibleDevices(physicalMeters, sender);
    // Fail loud if a referenced device is unreadable rather than combine a partial term
    assertFormulaInputsAccessible(referenced, allowed, validated.tags);
    const meterSets = toMeterPointSets(physicalMeters, validated.tags, allowed);
    const internalIds = [...allowed];

    const startMs = Date.now();
    const channelRows =
        internalIds.length > 0
            ? ((await deps.repo.queryEnergy15minByChannel({
                  internalIds,
                  from,
                  to,
                  tags: validated.tags
              })) as ChannelEnergyRow[])
            : [];
    const physicalRows = attributeMeterEnergy(
        meterSets,
        channelRows,
        bucket,
        validated.timezone ?? null
    );
    const formulaRows = evaluateFormulaMeters(formulaMeters, physicalRows);
    const trackedChannels = new Set(
        (await deps.repo.queryEmTrackedChannels(internalIds)).map(
            (c) => `${c.device}|${c.channel}`
        )
    );
    const trackedMeters = trackedMeterIds(
        meterSets,
        formulaMeters,
        trackedChannels
    );
    const incompleteRanges =
        trackedChannels.size > 0
            ? await meterIncompleteRanges(deps.repo, {
                  internalIds,
                  meterSets,
                  tags: validated.tags,
                  from,
                  to
              })
            : [];
    // Referenced-only physical meters are inputs, not results
    const requested = new Set(meterIds);
    const rows = attachBalancePositions(
        [...physicalRows, ...formulaRows].filter(
            (r) => r.meterId !== undefined && requested.has(r.meterId)
        ),
        all
    ).map((row) => ({
        ...row,
        completeness: meterCompleteness(trackedMeters, [row.meterId ?? -1])
    }));
    const executionMs = Date.now() - startMs;

    if (grouped) {
        return groupedResponse(rows, all, validated, {
            from,
            to,
            bucket,
            executionMs,
            incompleteRanges,
            trackedMeters
        });
    }
    return page(rows, validated, {
        from,
        to,
        bucket,
        executionMs,
        incompleteRanges,
        trackedMeters
    });
}

// A range on a channel no selected meter reads cannot make its numbers partial.
async function meterIncompleteRanges(
    repo: MeterQueryDeps['repo'],
    read: {
        internalIds: readonly number[];
        meterSets: readonly MeterPointSet[];
        tags: readonly string[];
        from: Date;
        to: Date;
    }
): Promise<EnergyIncompleteRange[]> {
    const points = new Set(
        read.meterSets.flatMap((m) =>
            m.points.map((p) => `${p.deviceId}|${p.channel}`)
        )
    );
    const ranges = (
        await readOpenRangesToFilter(repo, {...read, ids: read.internalIds})
    ).filter(
        (r) =>
            points.has(`${r.device}|${r.channel}`) &&
            rangeMatchesTags(r, read.tags)
    );
    if (ranges.length === 0) return [];
    const idMap = await repo.resolveExternalIds([
        ...new Set(ranges.map((r) => r.device))
    ]);
    return publicIncompleteRanges(ranges, idMap);
}

// Explicit meterIds, else meters in the group or location scope, else every org meter
async function groupedMeterIds(
    params: EnergyQueryParams,
    all: EnergyLogicalMeter[],
    sender: SenderCapabilities,
    deps: MeterQueryDeps
): Promise<number[]> {
    if (params.meterIds !== undefined) {
        if (params.scope !== undefined || params.devices !== undefined) {
            throw DomainError.invalidParams(
                'groupBy: meterIds is mutually exclusive with scope and devices'
            );
        }
        return params.meterIds;
    }
    return (await scopedMeters(params, all, sender, deps)).map((m) => m.id);
}

// Devices or tag scope resolve to device ids; group/location filter on the meter itself
async function scopedMeters(
    params: EnergyQueryParams,
    all: EnergyLogicalMeter[],
    sender: SenderCapabilities,
    deps: MeterQueryDeps
): Promise<EnergyLogicalMeter[]> {
    if (params.devices !== undefined) {
        return metersOnDevices(all, await deviceIds(params.devices, deps));
    }
    const scope = params.scope;
    if (!scope) return all;
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();
    await requireScopeRead(sender, scope, org, {
        resolve: (orgId, kind, id) =>
            deps.repo.resolveScopeShellyIDs({
                orgId,
                scopeKind: kind,
                scopeId: id
            })
    });
    if (scope.groupId !== undefined) {
        return all.filter((m) => m.groupId === scope.groupId);
    }
    if (scope.locationId !== undefined) {
        return all.filter((m) => m.locationId === scope.locationId);
    }
    if (scope.tagId !== undefined) {
        const shellyIDs = await deps.repo.resolveScopeShellyIDs({
            orgId: org,
            scopeKind: 'tag',
            scopeId: scope.tagId
        });
        return metersOnDevices(all, await deviceIds(shellyIDs, deps));
    }
    return all;
}

// Shared grouper with the report so they never drift; pagination applies to grouped rows
function groupedResponse(
    rows: EnergyQueryRow[],
    meters: EnergyLogicalMeter[],
    params: EnergyQueryParams,
    meta: ResponseMeta
): EnergyQueryResponse {
    const dimension = params.groupBy as NonNullable<
        EnergyQueryParams['groupBy']
    >;
    const groups = groupMeterRows(rows, meters, {
        dimension,
        totals: params.totals ?? false,
        // Formulas are a series under 'meter' but would double-count in role/kind/utility totals
        includeFormula: dimension === 'meter'
    });
    const paginated = params.limit !== undefined;
    const offset = params.offset ?? 0;
    const limit = params.limit ?? groups.length;
    const total = groups.length;
    const end = paginated ? Math.min(total, offset + limit) : total;
    const inRows = new Set(rows.map((row) => row.meterId));
    const groupMeters = (key: string): number[] =>
        meters
            .filter(
                (m) =>
                    inRows.has(m.id) &&
                    (dimension === 'meter' || !isFormula(m)) &&
                    dimensionOf(m, dimension)?.key === key
            )
            .map((m) => m.id);
    const pageRows = (offset < total ? groups.slice(offset, end) : []).map(
        (group) => ({
            ...group,
            completeness: meterCompleteness(
                meta.trackedMeters,
                groupMeters(group.key)
            )
        })
    );
    return {
        items: [],
        groups: pageRows,
        total,
        limit,
        offset,
        has_more: paginated && end < total,
        meta: {
            from: meta.from.toISOString(),
            to: meta.to.toISOString(),
            bucket: meta.bucket,
            executionMs: meta.executionMs
        },
        ...boundIncompleteRanges(meta.incompleteRanges)
    };
}

// Returns the internal ids of point devices the caller may read
async function accessibleDevices(
    meters: EnergyLogicalMeter[],
    sender: SenderCapabilities
): Promise<Set<number>> {
    const deviceIds = new Set<number>();
    for (const m of meters) for (const p of m.points) deviceIds.add(p.deviceId);
    const rows = [...deviceIds].map((deviceId) => ({deviceId}));
    const allowed = await filterRowsByDeviceAccess(rows, sender);
    return new Set(allowed.map((r) => r.deviceId));
}

function page(
    rows: EnergyQueryRow[],
    params: EnergyQueryParams,
    meta: ResponseMeta
): EnergyQueryResponse {
    const paginated = params.limit !== undefined;
    const offset = params.offset ?? 0;
    const limit = params.limit ?? rows.length;
    const total = rows.length;
    const end = paginated ? Math.min(total, offset + limit) : total;
    const items = offset < total ? rows.slice(offset, end) : [];
    const has_more = paginated && end < total;
    return pagedResponse(items, {
        limit,
        offset,
        has_more,
        from: meta.from,
        to: meta.to,
        bucket: meta.bucket,
        executionMs: meta.executionMs,
        gaps: boundIncompleteRanges(meta.incompleteRanges),
        // Exact — the full set is materialized in memory here.
        total
    });
}
