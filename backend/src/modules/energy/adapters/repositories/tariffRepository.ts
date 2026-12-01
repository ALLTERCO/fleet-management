/** DB effects go through callDb for test fakes; scalar results are named after the function */

import {
    TARIFF_SPEC_SCHEMA,
    type TariffAssignmentSpec,
    type TariffPriceComponentSpec,
    type TariffResolutionPoint,
    type TariffResolvedAssignment,
    type TariffSpec
} from '@contracts/tariff.js';
import {Injectable} from '@nestjs/common';
import {
    ValidationError,
    validateParams
} from '@platform/rpc/utils/validation.js';

import type {TariffAssignmentRow} from '../../application/types/energyTariffRepository.types';
import type {DbCaller} from '../../public/types/energy.statsRow.types.js';

export type {DbCaller};

interface TariffRepositoryDeps {
    callDb: DbCaller;
}

export class PersistedTariffValidationError extends Error {
    readonly code = 'invalid_persisted_tariff';

    constructor(cause: ValidationError) {
        super('tariff database function returned invalid data', {cause});
        this.name = 'PersistedTariffValidationError';
    }
}

interface TariffResolvedAssignmentRow {
    device_external_id: string;
    channel: number | null;
    tariff_id: number | null;
    scope_level: 'organization' | 'location' | 'device' | 'channel' | null;
    location_id: number | null;
    ambiguous: boolean;
    commodity: 'electricity' | 'water' | 'gas' | 'heat';
    direction: 'import' | 'export';
}

@Injectable()
export class TariffRepository {
    readonly #deps: TariffRepositoryDeps;

    constructor(deps: TariffRepositoryDeps) {
        this.#deps = deps;
    }

    /** List tariffs for an org — headers plus contract provenance. */
    async list(org: string): Promise<
        Array<{
            id: number;
            name: string;
            kind: string;
            currency: string;
            effective_from: string | null;
            effective_to: string | null;
            source_reference: string | null;
            commodity: string;
            billed_unit: string;
        }>
    > {
        const res = await this.#deps.callDb('organization.fn_tariff_list', {
            p_org: org
        });
        return (res?.rows ?? []) as Array<{
            id: number;
            name: string;
            kind: string;
            currency: string;
            effective_from: string | null;
            effective_to: string | null;
            source_reference: string | null;
            commodity: string;
            billed_unit: string;
        }>;
    }

    /** One tariff with nested seasons and windows; unwrap the function-named JSONB column */
    async get(org: string, id: number): Promise<TariffSpec | null> {
        const res = await this.#deps.callDb('organization.fn_tariff_get', {
            p_org: org,
            p_id: id
        });
        const row = res?.rows?.[0];
        const tariff = row ? Object.values(row)[0] : null;
        if (!tariff) return null;
        const validated = validatePersistedTariff(tariff);
        return {
            ...validated,
            components: await this.listComponents(org, id)
        };
    }

    async listComponents(
        org: string,
        tariffId: number
    ): Promise<TariffPriceComponentSpec[]> {
        const res = await this.#deps.callDb(
            'organization.fn_tariff_component_list',
            {p_org: org, p_tariff_id: tariffId}
        );
        return (res?.rows ?? []).map((raw) => {
            const row = raw as Record<string, unknown>;
            return {
                code: String(row.code),
                name: String(row.name),
                sequence: Number(row.sequence),
                chargeType:
                    row.charge_type as TariffPriceComponentSpec['chargeType'],
                chargeClass: String(row.charge_class),
                basis: row.basis as TariffPriceComponentSpec['basis'],
                rate: Number(row.rate),
                appliesTo: (row.applies_to as string[] | null) ?? [],
                taxable: Boolean(row.taxable),
                effectiveFrom: (row.effective_from as string | null) ?? null,
                effectiveTo: (row.effective_to as string | null) ?? null,
                sourceReference: (row.source_reference as string | null) ?? null
            };
        });
    }

    async writeComponents(
        org: string,
        tariffId: number,
        components: readonly TariffPriceComponentSpec[]
    ): Promise<void> {
        await this.#deps.callDb('organization.fn_tariff_write_components', {
            p_org: org,
            p_tariff_id: tariffId,
            p_components: JSON.stringify(components)
        });
    }

    /** Insert when spec.id is absent, else update; scalar column is function-named */
    async upsert(org: string, spec: TariffSpec): Promise<number> {
        const method =
            spec.components == null
                ? 'organization.fn_tariff_upsert'
                : 'organization.fn_tariff_upsert_with_components';
        const res = await this.#deps.callDb(method, {
            p_org: org,
            p_payload: spec
        });
        return Object.values(res!.rows[0] as object)[0] as number;
    }

    /** Delete a tariff by id within the org. Returns the number of rows deleted. */
    async delete(org: string, id: number): Promise<number> {
        const res = await this.#deps.callDb('organization.fn_tariff_delete', {
            p_org: org,
            p_id: id
        });
        return Object.values(res!.rows[0] as object)[0] as number;
    }

    /** All assignments for the org, for resolving per-(device,channel) tariffs */
    async listAssignments(org: string): Promise<TariffAssignmentRow[]> {
        const [imports, exports] = await Promise.all([
            this.#deps.callDb('organization.fn_tariff_list_assignments', {
                p_org: org
            }),
            this.#deps.callDb(
                'organization.fn_tariff_list_export_assignments',
                {p_org: org}
            )
        ]);
        return [
            ...((imports?.rows ?? []) as TariffAssignmentRow[]).map((row) => ({
                ...row,
                direction: 'import' as const
            })),
            ...((exports?.rows ?? []) as TariffAssignmentRow[]).map((row) => ({
                ...row,
                direction: 'export' as const
            }))
        ];
    }

    async resolveAssignments(
        org: string,
        points: readonly TariffResolutionPoint[]
    ): Promise<TariffResolvedAssignment[]> {
        const importPoints = points.filter(
            (point) => (point.direction ?? 'import') === 'import'
        );
        const exportPoints = points.filter(
            (point) => point.direction === 'export'
        );
        const encode = (selected: readonly TariffResolutionPoint[]) =>
            JSON.stringify(
                selected.map((point) => ({
                    device_external_id: point.deviceExternalId,
                    channel: point.channel,
                    commodity: point.commodity ?? 'electricity'
                }))
            );
        const [imports, exports] = await Promise.all([
            importPoints.length
                ? this.#deps.callDb(
                      'organization.fn_tariff_resolve_assignments',
                      {p_org: org, p_points: encode(importPoints)}
                  )
                : Promise.resolve({rows: []}),
            exportPoints.length
                ? this.#deps.callDb(
                      'organization.fn_tariff_resolve_export_assignments',
                      {p_org: org, p_points: encode(exportPoints)}
                  )
                : Promise.resolve({rows: []})
        ]);
        const rows = [
            ...((imports?.rows ?? []) as TariffResolvedAssignmentRow[]).map(
                (row) => ({...row, direction: 'import' as const})
            ),
            ...((exports?.rows ?? []) as TariffResolvedAssignmentRow[]).map(
                (row) => ({...row, direction: 'export' as const})
            )
        ];
        return rows.map((row) => ({
            deviceExternalId: row.device_external_id,
            channel: row.channel,
            commodity: row.commodity ?? 'electricity',
            direction: row.direction,
            tariffId: row.tariff_id,
            scopeLevel: row.scope_level,
            locationId: row.location_id,
            ambiguous: row.ambiguous
        }));
    }

    /** Upsert or (del=true) remove an assignment; the SQL function returns VOID */
    async assign(
        org: string,
        spec: TariffAssignmentSpec,
        del = false
    ): Promise<void> {
        const method =
            spec.direction === 'export'
                ? 'organization.fn_tariff_assign_export'
                : 'organization.fn_tariff_assign';
        await this.#deps.callDb(method, {
            p_org: org,
            p_payload: spec,
            p_delete: del
        });
    }
}

function validatePersistedTariff(value: unknown): TariffSpec {
    try {
        return validateParams<TariffSpec>(value, TARIFF_SPEC_SCHEMA);
    } catch (error) {
        if (error instanceof ValidationError) {
            throw new PersistedTariffValidationError(error);
        }
        throw error;
    }
}
