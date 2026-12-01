// Stored history is the source of points; live snapshot adds componentKey and availability

import RpcError from '@platform/rpc/types/RpcError';

import {
    loadVirtualEnergySources,
    type VirtualEnergySource
} from '../../../../virtual-devices/application/services/virtualDevice/energySources';
import {type HistoryPoint} from '../../../public/types/energy.measurementPoints.types';
import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {
    buildAssignments,
    measurementPointIdentity,
    scopeSelector
} from '../../utils/energyListMeasurementPointsHandler.util';
import {mergeMeasurementPoints} from '../../utils/energyMeasurementPoints.util';
import {statsTagAggregation} from '../energyTagAggregation';
import {deviceMeasurementPoints} from './measurementPoints';
import {resolveScope} from './queryHandler';

import type {
    EnergyListMeasurementPointsParams,
    EnergyListMeasurementPointsResponse,
    EnergyLogicalMeter,
    EnergyMeasurementPoint
} from '@contracts/energy';
import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {SnapshotLookup} from '../../types/energyListMeasurementPointsHandler.types';
import type {MeasurementPointHistoryRow} from '../../types/energyRepository.types';

interface ListMeasurementPointsDeps {
    lookup: SnapshotLookup;
    listMeters: (org: string) => Promise<EnergyLogicalMeter[]>;
    loadVirtualSources?: typeof loadVirtualEnergySources;
}

export async function handleListMeasurementPoints(
    validated: EnergyListMeasurementPointsParams,
    sender: SenderCapabilities,
    repo: EnergyRepository,
    deps: ListMeasurementPointsDeps
): Promise<EnergyListMeasurementPointsResponse> {
    const selector = scopeSelector(validated);
    const org = sender.getOrganizationId();
    if (!org) throw RpcError.Unauthorized();

    const {internalIds, idMap} = await resolveScope(sender, selector, repo);
    if (internalIds.length === 0) return {points: []};

    const virtualIds = internalIds.filter((id) =>
        idMap[id]?.startsWith('vdev_')
    );
    const virtualSources = virtualIds.length
        ? await (deps.loadVirtualSources ?? loadVirtualEnergySources)(
              org,
              virtualIds
          )
        : new Map<number, VirtualEnergySource[]>();
    const sourceIds = [
        ...new Set([
            ...internalIds,
            ...[...virtualSources.values()]
                .flat()
                .map((source) => source.sourceDeviceListId)
        ])
    ];
    const history = groupHistoryByDevice(
        await repo.listMeasurementPointHistory(sourceIds)
    );
    const assignments = buildAssignments(await deps.listMeters(org));

    const includeAssigned = validated.includeAssigned ?? true;
    const points = new Map<string, EnergyMeasurementPoint>();
    for (const internalId of internalIds) {
        const linked = virtualSources.get(internalId);
        if (linked?.length) {
            for (const source of linked) {
                for (const point of linkedSourcePoints(
                    source,
                    history,
                    deps,
                    assignments
                )) {
                    if (!includeAssigned && point.assignedMeterId !== undefined)
                        continue;
                    points.set(measurementPointIdentity(point), point);
                }
            }
            continue;
        }
        const shellyID = idMap[internalId];
        const snapshot = deps.lookup(shellyID);
        const merged = mergeMeasurementPoints({
            deviceId: internalId,
            shellyID,
            history: history.get(internalId) ?? [],
            live: snapshot ? deviceMeasurementPoints(snapshot) : [],
            assignments
        });
        for (const p of merged) {
            if (!includeAssigned && p.assignedMeterId !== undefined) continue;
            points.set(measurementPointIdentity(p), p);
        }
    }
    return {points: [...points.values()]};
}

function linkedSourcePoints(
    source: VirtualEnergySource,
    history: Map<number, HistoryPoint[]>,
    deps: ListMeasurementPointsDeps,
    assignments: ReadonlyMap<string, number>
): EnergyMeasurementPoint[] {
    const sourceHistory = (history.get(source.sourceDeviceListId) ?? []).filter(
        (point) => point.channel === source.channel && point.tag === source.tag
    );
    const snapshot = deps.lookup(source.sourceExternalId);
    const live = snapshot
        ? deviceMeasurementPoints(snapshot).filter(
              (point) =>
                  point.channel === source.channel && point.tag === source.tag
          )
        : [];
    return mergeMeasurementPoints({
        // Logical meters own the canonical point; device.list id survives external-id replacement
        deviceId: source.sourceDeviceListId,
        shellyID: source.sourceExternalId,
        history: sourceHistory,
        live,
        assignments
    });
}

function groupHistoryByDevice(
    rows: readonly MeasurementPointHistoryRow[]
): Map<number, HistoryPoint[]> {
    const byDevice = new Map<number, HistoryPoint[]>();
    for (const r of rows) {
        const list = byDevice.get(r.device) ?? [];
        list.push(toHistoryPoint(r));
        byDevice.set(r.device, list);
    }
    return byDevice;
}

// Energy tags store per-bucket energy so the latest sum is the sample; others average
function toHistoryPoint(r: MeasurementPointHistoryRow): HistoryPoint {
    const isEnergy = statsTagAggregation(r.tag) === 'sum';
    const sampleValue =
        isEnergy || r.sample_count <= 0
            ? r.sum_val
            : r.sum_val / r.sample_count;
    return {
        channel: r.channel,
        phase: r.phase as HistoryPoint['phase'],
        tag: r.tag as HistoryPoint['tag'],
        electricalDomain: r.domain as HistoryPoint['electricalDomain'],
        sampleValue,
        sampleTs: r.sample_ts
    };
}
