import {Injectable} from '@nestjs/common';
import {type DbResult, type rawCall} from '@platform/database/PostgresProvider';
import {translatePgError} from '@platform/rpc/types/dbErrors';

import {EnergyRevision} from '../../application/services/energyRevision';
import {
    ineligibilityReasons,
    nullableString
} from '../../application/utils/energyCommodityRepairRepository.util';

import type {
    EnergyApplyCommodityRepairResponse,
    EnergyPreviewCommodityRepairParams,
    EnergyPreviewCommodityRepairResponse
} from '@contracts/energy';

export type RawCall = typeof rawCall;

/** What CommodityRepairRepository offers its takers. */
export interface CommodityRepairRepositoryContract
    extends Pick<CommodityRepairRepository, 'preview' | 'apply'> {}

@Injectable()
export class CommodityRepairRepository
    implements CommodityRepairRepositoryContract
{
    public constructor(
        private readonly call: RawCall,
        private readonly energyRevision: EnergyRevision
    ) {}

    async preview(
        organizationId: string,
        params: EnergyPreviewCommodityRepairParams,
        requestedBy: string | null
    ): Promise<EnergyPreviewCommodityRepairResponse> {
        const result = await this.call(
            'device_em.fn_preview_commodity_repair',
            {
                p_organization_id: organizationId,
                p_device: params.deviceId,
                p_channel: params.channel,
                p_tag: params.tag,
                p_from: params.from,
                p_to: params.to,
                p_expected_commodity: params.expectedCommodity,
                p_expected_electrical_source: params.expectedElectricalSource,
                p_target_commodity: params.targetCommodity,
                p_target_electrical_source: params.targetElectricalSource,
                p_source_reference: params.sourceReference,
                p_requested_by: requestedBy
            }
        );
        const row = CommodityRepairRepository.firstRow(result);
        const rowCount = Number(row.row_count);
        const rollupConflictCount = Number(row.rollup_conflict_count);
        const rawConflictCount = Number(row.raw_conflict_count);
        const dirtyCount = Number(row.dirty_count);
        return {
            previewId: Number(row.preview_id),
            eligible: Boolean(row.eligible),
            rowCount,
            rawRowCount: Number(row.raw_row_count),
            quantity: Number(row.quantity),
            conflictCount: rollupConflictCount + rawConflictCount,
            rollupConflictCount,
            rawConflictCount,
            dirtyCount,
            ineligibilityReasons: ineligibilityReasons({
                rowCount,
                rollupConflictCount,
                rawConflictCount,
                dirtyCount
            }),
            firstBucket: nullableString(row.first_bucket),
            lastBucket: nullableString(row.last_bucket)
        };
    }

    async apply(
        organizationId: string,
        previewId: number,
        deviceId: number,
        appliedBy: string | null
    ): Promise<EnergyApplyCommodityRepairResponse> {
        // The function names a missing preview by a domain kind in DETAIL.
        const result = await this.call('device_em.fn_apply_commodity_repair', {
            p_organization_id: organizationId,
            p_preview_id: previewId,
            p_device: deviceId,
            p_applied_by: appliedBy
        }).catch((error: unknown) => {
            throw translatePgError(error, 'commodity repair apply');
        });
        const row = CommodityRepairRepository.firstRow(result);
        await this.energyRevision.bumpEnergyRevisions([organizationId]);
        return {
            previewId: Number(row.preview_id),
            status: 'applied',
            appliedRows: Number(row.applied_rows),
            rawRowsReclassified: Number(row.raw_rows_reclassified),
            coverageStart: String(row.coverage_start),
            appliedAt: String(row.applied_at)
        };
    }

    private static firstRow(result: unknown): Record<string, unknown> {
        const row = (result as DbResult)?.rows?.[0];
        if (!row)
            throw new Error(
                'Commodity repair database function returned no row'
            );
        return row;
    }
}
