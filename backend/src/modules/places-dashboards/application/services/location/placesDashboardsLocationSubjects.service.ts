import {type LocationSubjectType} from '@contracts/location';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {Injectable} from '@nestjs/common';
import {queryRows} from '@platform/database/PostgresProvider';
import {DomainError} from '@platform/shared/errors/domainError';

/** What PlacesDashboardsLocationSubjectsService offers its takers. */
interface PlacesDashboardsLocationSubjectsServiceContract
    extends Pick<
        PlacesDashboardsLocationSubjectsService,
        | 'assertGroupBelongsToOrg'
        | 'assertDeviceSubjectBelongsToOrg'
        | 'assertLocationSubjectBelongsToOrg'
        | 'assertLocationSubjectsBelongToOrg'
    > {}

@Injectable()
export class PlacesDashboardsLocationSubjectsService
    implements PlacesDashboardsLocationSubjectsServiceContract
{
    constructor(private readonly devicesRegistry: DevicesRegistryFacade) {}

    public async assertGroupBelongsToOrg(
        orgId: string,
        subjectId: string
    ): Promise<void> {
        const groupId = Number(subjectId);
        if (!Number.isInteger(groupId))
            throw DomainError.notFound('group', subjectId);
        const rows = await queryRows(
            `SELECT 1 FROM organization.groups
              WHERE organization_id = $1 AND id = $2
              LIMIT 1`,
            [orgId, groupId]
        );
        if (rows.length === 0) throw DomainError.notFound('group', subjectId);
    }

    public async assertDeviceSubjectBelongsToOrg(
        orgId: string,
        subjectType: LocationSubjectType,
        subjectId: string
    ): Promise<void> {
        let shellyID = subjectId;
        if (subjectType === 'entity') {
            const ref = this.devicesRegistry.findEntityAndDevice(subjectId);
            if (!ref) {
                const rows = await queryRows(
                    `SELECT 1
                       FROM organization.fn_normalize_entity_subject($1, $2) n
                       JOIN device.list dl
                         ON dl.id = n.device_id AND dl.purge_due_at IS NULL
                      WHERE n.device_id IS NOT NULL`,
                    [orgId, subjectId]
                );
                if (rows.length === 0)
                    throw DomainError.notFound('entity', subjectId);
                return;
            }
            shellyID = ref.device.shellyID;
        }
        const rows = await queryRows(
            `SELECT 1 FROM device.list
              WHERE organization_id = $1
                AND external_id = $2
                AND purge_due_at IS NULL
              LIMIT 1`,
            [orgId, shellyID]
        );
        if (rows.length === 0)
            throw DomainError.notFound(subjectType, subjectId);
    }

    public async assertLocationSubjectBelongsToOrg(
        orgId: string,
        subjectType: LocationSubjectType,
        subjectId: string
    ): Promise<void> {
        if (subjectType === 'group') {
            return this.assertGroupBelongsToOrg(orgId, subjectId);
        }
        return this.assertDeviceSubjectBelongsToOrg(
            orgId,
            subjectType,
            subjectId
        );
    }

    // One query per subject type, not per subject (bulk assign of N would fire N SELECTs)
    public async assertLocationSubjectsBelongToOrg(
        orgId: string,
        subjects: Array<{subjectType: LocationSubjectType; subjectId: string}>
    ): Promise<void> {
        // shellyID maps to its original subject so a missing device reports the right type and id
        const deviceCheck = new Map<
            string,
            {subjectType: LocationSubjectType; subjectId: string}
        >();
        const legacyEntityCheck = new Map<
            string,
            {subjectType: LocationSubjectType; subjectId: string}
        >();
        const groupIds: number[] = [];
        for (const s of subjects) {
            if (s.subjectType === 'group') {
                const gid = Number(s.subjectId);
                if (!Number.isInteger(gid)) {
                    throw DomainError.notFound('group', s.subjectId);
                }
                groupIds.push(gid);
            } else if (s.subjectType === 'entity') {
                const ref = this.devicesRegistry.findEntityAndDevice(
                    s.subjectId
                );
                if (!ref) {
                    legacyEntityCheck.set(s.subjectId, s);
                    continue;
                }
                deviceCheck.set(ref.device.shellyID, s);
            } else {
                deviceCheck.set(s.subjectId, s);
            }
        }

        if (legacyEntityCheck.size > 0) {
            const ids = [...legacyEntityCheck.keys()];
            const rows = await queryRows<{subject_id: string}>(
                `SELECT input.subject_id
                   FROM unnest($2::text[]) input(subject_id)
                   CROSS JOIN LATERAL organization.fn_normalize_entity_subject(
                       $1, input.subject_id
                   ) normalized
                   JOIN device.list dl
                     ON dl.id = normalized.device_id AND dl.purge_due_at IS NULL
                  WHERE normalized.device_id IS NOT NULL`,
                [orgId, ids]
            );
            const found = new Set(rows.map((row) => row.subject_id));
            for (const [subjectId] of legacyEntityCheck) {
                if (!found.has(subjectId)) {
                    throw DomainError.notFound('entity', subjectId);
                }
            }
        }

        if (deviceCheck.size > 0) {
            const ids = [...deviceCheck.keys()];
            const rows = await queryRows(
                `SELECT external_id FROM device.list
                  WHERE organization_id = $1 AND external_id = ANY($2)
                    AND purge_due_at IS NULL`,
                [orgId, ids]
            );
            const found = new Set(rows.map((r) => r.external_id as string));
            for (const [shellyID, subj] of deviceCheck) {
                if (!found.has(shellyID)) {
                    throw DomainError.notFound(
                        subj.subjectType,
                        subj.subjectId
                    );
                }
            }
        }

        if (groupIds.length > 0) {
            const rows = await queryRows(
                `SELECT id FROM organization.groups
                  WHERE organization_id = $1 AND id = ANY($2)`,
                [orgId, groupIds]
            );
            const found = new Set(rows.map((r) => Number(r.id)));
            for (const gid of groupIds) {
                if (!found.has(gid))
                    throw DomainError.notFound('group', String(gid));
            }
        }
    }
}
