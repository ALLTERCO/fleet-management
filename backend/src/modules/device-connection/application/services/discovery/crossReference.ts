// Own module so the LAN scan and single-host probe share it without a cycle

import {Injectable} from '@nestjs/common';
import {queryRows} from '@platform/database/PostgresProvider';
import {getLogger} from '@platform/shared/services/logging/logger';

import type {
    CrossReferenceResult,
    RawHit
} from '../../types/discovery/deviceConnectionCrossReference.types';

interface CrossReferenceInput {
    orgId: string;
    hits: RawHit[];
}

/** What CrossReference offers its takers. */
interface CrossReferenceContract
    extends Pick<CrossReference, 'crossReference'> {}

@Injectable()
export class CrossReference implements CrossReferenceContract {
    private readonly logger = getLogger('discovery-scan');

    // Org predicate is mandatory: otherwise org A learns org B's fleet from a shared LAN scan
    async crossReference(
        input: CrossReferenceInput
    ): Promise<CrossReferenceResult> {
        const {orgId, hits} = input;
        if (hits.length === 0) return {known: new Set(), inWaiting: new Set()};
        const ids = hits.map((h) => h.shellyId);
        const [known, inWaiting] = await Promise.all([
            this.fetchKnownExternalIds(ids, orgId),
            this.fetchInWaitingShellyIds(ids, orgId)
        ]);
        return {known, inWaiting};
    }

    // Fail closed: a DB outage must not flip a claimed device to admissible; re-throw
    private async logAndRethrow(label: string, err: unknown): Promise<never> {
        this.logger.warn('%s cross-ref failed', label, {err});
        throw err;
    }

    private async fetchKnownExternalIds(
        ids: string[],
        orgId: string
    ): Promise<Set<string>> {
        const rows = await queryRows<{external_id: string}>(
            `SELECT external_id
               FROM device.list
              WHERE external_id = ANY($1::text[])
                AND organization_id = $2`,
            [ids, orgId]
        ).catch((err) => this.logAndRethrow('device.list', err));
        return new Set(rows.map((r) => r.external_id));
    }

    private async fetchInWaitingShellyIds(
        ids: string[],
        orgId: string
    ): Promise<Set<string>> {
        const rows = await queryRows<{shelly_id: string}>(
            `SELECT shelly_id
               FROM organization.pending_admission
              WHERE shelly_id = ANY($1::text[])
                AND consumed_at IS NULL
                AND expires_at > now()
                AND organization_id = $2`,
            [ids, orgId]
        ).catch((err) => this.logAndRethrow('pending_admission', err));
        return new Set(rows.map((r) => r.shelly_id));
    }
}
