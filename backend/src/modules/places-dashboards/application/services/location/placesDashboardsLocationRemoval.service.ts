import {
    LocationDeleteParamsDto,
    LocationDeleteSubtreeParamsDto
} from '@contracts/location.params.dto';
import {Injectable} from '@nestjs/common';
import {callMethod} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {DomainError} from '@platform/shared/errors/domainError';

import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {PlacesDashboardsLocationRowsService} from './placesDashboardsLocationRows.service';

import type {Caller} from '@platform/rpc/Caller';

/** What PlacesDashboardsLocationRemovalService offers its takers. */
interface PlacesDashboardsLocationRemovalServiceContract
    extends Pick<
        PlacesDashboardsLocationRemovalService,
        'delete' | 'deleteSubtree'
    > {}

@Injectable()
export class PlacesDashboardsLocationRemovalService
    implements PlacesDashboardsLocationRemovalServiceContract
{
    public constructor(
        private readonly events: PlacesDashboardsDeviceEventsService,
        private readonly rows: PlacesDashboardsLocationRowsService
    ) {}

    public async delete(
        p: LocationDeleteParamsDto,
        sender: Caller
    ): Promise<{deleted: boolean}> {
        const orgId = requireOrganizationId(sender, p);

        try {
            const result = await callMethod('organization.fn_location_delete', {
                p_organization_id: orgId,
                p_id: p.id
            });
            const row = result?.rows?.[0] as {deleted: boolean} | undefined;
            const deleted = Boolean(row?.deleted);
            if (deleted) {
                this.events.invalidateOrganizationAccess(orgId);
                this.events.emitLocationDeleted(p.id, orgId);
            }
            return {deleted};
        } catch (err: unknown) {
            throw this.rows.translateDbError(err, 'delete');
        }
    }

    public async deleteSubtree(
        p: LocationDeleteSubtreeParamsDto,
        sender: Caller
    ): Promise<{
        rootId: number;
        deletedIds: number[];
        deletedCount: number;
        removedAssignments: number;
    }> {
        const orgId = requireOrganizationId(sender, p);

        try {
            const subtreeResult = await callMethod(
                'organization.fn_location_descendant_ids',
                {
                    p_organization_id: orgId,
                    p_location_id: p.id,
                    p_include_self: true
                }
            );
            const expectedIds = [
                ...new Set(
                    ((subtreeResult?.rows ?? []) as Array<{id: number}>)
                        .map((row) => Number(row.id))
                        .filter(Number.isInteger)
                )
            ].sort((left, right) => left - right);

            // Root decorator cannot see deeper denials; review every row before the lock, then bind it
            for (const id of expectedIds) {
                if (
                    !(await sender.evaluateComponentPermissionAsync({
                        component: 'locations',
                        operation: 'delete',
                        itemId: id
                    }))
                ) {
                    throw RpcError.PermissionDenied(sender.isAuthenticated());
                }
            }

            const result = await callMethod(
                'organization.fn_location_delete_subtree_checked',
                {
                    p_organization_id: orgId,
                    p_root_id: p.id,
                    p_expected_ids: expectedIds
                }
            );
            const row = result?.rows?.[0] as
                | {
                      deleted_ids?: number[] | null;
                      removed_assignments?: number | string | null;
                      subtree_changed?: boolean | null;
                  }
                | undefined;
            if (row?.subtree_changed) {
                throw new DomainError('LocationSubtreeChanged');
            }
            const deletedIds = Array.isArray(row?.deleted_ids)
                ? row.deleted_ids.map(Number).filter(Number.isInteger)
                : [];
            const removedAssignments = Number(row?.removed_assignments ?? 0);

            if (deletedIds.length > 0) {
                this.events.invalidateOrganizationAccess(orgId);
                for (const id of deletedIds) {
                    this.events.emitLocationDeleted(id, orgId);
                }
            }

            return {
                rootId: p.id,
                deletedIds,
                deletedCount: deletedIds.length,
                removedAssignments: Number.isFinite(removedAssignments)
                    ? removedAssignments
                    : 0
            };
        } catch (err: unknown) {
            throw this.rows.translateDbError(err, 'delete');
        }
    }
}
