// SQL wrapper over fn_*_meter_connection(s); org-scoped, same-org FK blocks cross-tenant

import {
    callMethod,
    type DbResult,
    extractScalarBoolean,
    extractScalarNumber,
    rawCall
} from '@platform/database/PostgresProvider';

import type {EnergyMeterConnection} from '@contracts/energy';
import type {SaveMeterConnectionDbParams} from '../../application/types/energyMeterConnectionRepository.types';

export async function saveMeterConnection(
    params: SaveMeterConnectionDbParams
): Promise<number> {
    const result = await callMethod('fm.fn_save_meter_connection', {
        p_id: params.id,
        p_org: params.org,
        p_meter_id: params.meterId,
        p_from_node: params.fromNode,
        p_to_node: params.toNode,
        p_positive_direction: params.positiveDirection
    });
    return extractScalarNumber(result);
}

export async function deleteMeterConnection(
    id: number,
    org: string
): Promise<boolean> {
    const result = await callMethod('fm.fn_delete_meter_connection', {
        p_id: id,
        p_org: org
    });
    return extractScalarBoolean(result);
}

export async function listMeterConnections(
    org: string
): Promise<EnergyMeterConnection[]> {
    const result = await rawCall('fm.fn_list_meter_connections', {
        p_org: org
    });
    return mapConnectionRows(result);
}

function mapConnectionRows(result: unknown): EnergyMeterConnection[] {
    const rows = (result as DbResult)?.rows ?? [];
    return rows.map((r) => ({
        id: Number(r.id),
        meterId: Number(r.meter_id),
        fromNode: r.from_node as EnergyMeterConnection['fromNode'],
        toNode: r.to_node as EnergyMeterConnection['toNode'],
        positiveDirection:
            r.positive_direction as EnergyMeterConnection['positiveDirection']
    }));
}
