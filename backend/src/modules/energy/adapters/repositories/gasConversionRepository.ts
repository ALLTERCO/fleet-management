import {Injectable} from '@nestjs/common';

import {
    dateString,
    dateTimeString,
    nullableNumber,
    pageFromRows
} from '../../application/utils/energyGasConversionRepository.util';

import type {
    GasCalorificValue,
    GasConversionProfile
} from '../../application/services/report/gasConversion';
import type {GasConversionPage} from '../../application/types/energyGasConversionRepository.types';
import type {DbCaller} from './tariffRepository';

interface GasPricingZoneRecord {
    id: number;
    name: string;
    zoneKind: string;
    externalCode: string;
    timezone: string;
    dayBoundary: string;
}

interface GasConversionProfileRecord {
    id: number;
    deviceExternalId: string;
    channel: number | null;
    pricingZoneId: number;
    meteredUnit: GasConversionProfile['meteredUnit'];
    billedUnit: GasConversionProfile['billedUnit'];
    volumeState: GasConversionProfile['volumeState'];
    correctionMode: GasConversionProfile['correctionMode'];
    correctionFactor: number | null;
    metricFactor: number | null;
    energyDivisor: number;
    effectiveFrom: string;
    effectiveTo: string | null;
    sourceReference: string;
    revision: number;
    createdAt: string;
}

interface GasCalorificValueRecord extends GasCalorificValue {
    pricingZoneId: number;
    createdAt: string;
}

/** The database call the repository runs its functions through; the module's factory hands it in. */
interface GasConversionDbCaller extends DbCaller {}

@Injectable()
export class GasConversionRepository {
    constructor(private readonly callDb: GasConversionDbCaller) {}

    async upsertZone(orgId: string, payload: unknown): Promise<number> {
        const result = await this.callDb(
            'organization.fn_gas_pricing_zone_upsert',
            {p_org: orgId, p_payload: payload}
        );
        return Number(Object.values(result!.rows[0] as object)[0]);
    }

    async upsertProfile(orgId: string, payload: unknown): Promise<number> {
        const result = await this.callDb(
            'organization.fn_gas_conversion_profile_upsert',
            {p_org: orgId, p_payload: payload}
        );
        return Number(Object.values(result!.rows[0] as object)[0]);
    }

    async addCalorificValue(orgId: string, payload: unknown): Promise<number> {
        const result = await this.callDb(
            'organization.fn_gas_calorific_value_add',
            {p_org: orgId, p_payload: payload}
        );
        return Number(Object.values(result!.rows[0] as object)[0]);
    }

    async listZones(input: {
        orgId: string;
        limit?: number;
        beforeId?: number;
    }): Promise<GasConversionPage<GasPricingZoneRecord>> {
        const limit = input.limit ?? 100;
        const result = await this.callDb(
            'organization.fn_gas_pricing_zone_list',
            {
                p_org: input.orgId,
                p_limit: limit + 1,
                p_before_id: input.beforeId ?? null
            }
        );
        return pageFromRows(result?.rows ?? [], limit, (raw) => {
            const row = raw as Record<string, unknown>;
            return {
                id: Number(row.id),
                name: String(row.name),
                zoneKind: String(row.zone_kind),
                externalCode: String(row.external_code),
                timezone: String(row.timezone),
                dayBoundary: String(row.day_boundary)
            };
        });
    }

    async listAdminProfiles(input: {
        orgId: string;
        deviceExternalId?: string;
        channel?: number;
        limit?: number;
        beforeId?: number;
    }): Promise<GasConversionPage<GasConversionProfileRecord>> {
        const limit = input.limit ?? 100;
        const result = await this.callDb(
            'organization.fn_gas_conversion_profile_admin_list',
            {
                p_org: input.orgId,
                p_device_external_id: input.deviceExternalId ?? null,
                p_channel: input.channel ?? null,
                p_limit: limit + 1,
                p_before_id: input.beforeId ?? null
            }
        );
        return pageFromRows(
            result?.rows ?? [],
            limit,
            GasConversionRepository.adminProfileFromRow
        );
    }

    async listCalorificValues(input: {
        orgId: string;
        pricingZoneId?: number;
        gasDayFrom?: string;
        gasDayTo?: string;
        limit?: number;
        beforeId?: number;
    }): Promise<GasConversionPage<GasCalorificValueRecord>> {
        const limit = input.limit ?? 100;
        const result = await this.callDb(
            'organization.fn_gas_calorific_value_list',
            {
                p_org: input.orgId,
                p_pricing_zone_id: input.pricingZoneId ?? null,
                p_gas_day_from: input.gasDayFrom ?? null,
                p_gas_day_to: input.gasDayTo ?? null,
                p_limit: limit + 1,
                p_before_id: input.beforeId ?? null
            }
        );
        return pageFromRows(
            result?.rows ?? [],
            limit,
            GasConversionRepository.calorificValueFromRow
        );
    }

    async resolveProfile(input: {
        orgId: string;
        deviceExternalId: string;
        channel: number | null;
        from: string;
        to: string;
    }): Promise<GasConversionProfile | null> {
        const result = await this.callDb(
            'organization.fn_gas_conversion_profile_resolve',
            {
                p_org: input.orgId,
                p_device_external_id: input.deviceExternalId,
                p_channel: input.channel,
                p_from: input.from,
                p_to: input.to
            }
        );
        const row = result?.rows?.[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        return GasConversionRepository.profileFromRow(row);
    }

    async listProfiles(input: {
        orgId: string;
        deviceExternalId: string;
        channel: number | null;
        from: string;
        to: string;
    }): Promise<GasConversionProfile[]> {
        const result = await this.callDb(
            'organization.fn_gas_conversion_profile_list',
            {
                p_org: input.orgId,
                p_device_external_id: input.deviceExternalId,
                p_channel: input.channel,
                p_from: input.from,
                p_to: input.to
            }
        );
        return (result?.rows ?? []).map((raw) =>
            GasConversionRepository.profileFromRow(raw)
        );
    }

    async resolveCalorificValues(input: {
        orgId: string;
        pricingZoneId: number;
        from: string;
        to: string;
    }): Promise<GasCalorificValue[]> {
        const result = await this.callDb(
            'organization.fn_gas_calorific_value_resolve',
            {
                p_org: input.orgId,
                p_zone: input.pricingZoneId,
                p_from: input.from,
                p_to: input.to
            }
        );
        return (result?.rows ?? []).map((raw) =>
            GasConversionRepository.calorificValueFromRow(raw)
        );
    }

    private static adminProfileFromRow(
        raw: unknown
    ): GasConversionProfileRecord {
        const row = raw as Record<string, unknown>;
        return {
            id: Number(row.id),
            deviceExternalId: String(row.device_external_id),
            channel: nullableNumber(row.channel),
            pricingZoneId: Number(row.pricing_zone_id),
            meteredUnit:
                row.metered_unit as GasConversionProfile['meteredUnit'],
            billedUnit: row.billed_unit as GasConversionProfile['billedUnit'],
            volumeState:
                row.volume_state as GasConversionProfile['volumeState'],
            correctionMode:
                row.correction_mode as GasConversionProfile['correctionMode'],
            correctionFactor: nullableNumber(row.correction_factor),
            metricFactor: nullableNumber(row.metric_factor),
            energyDivisor: Number(row.energy_divisor),
            effectiveFrom: dateString(row.effective_from),
            effectiveTo:
                row.effective_to == null ? null : dateString(row.effective_to),
            sourceReference: String(row.source_reference),
            revision: Number(row.revision),
            createdAt: dateTimeString(row.created_at)
        };
    }

    private static calorificValueFromRow(
        raw: unknown
    ): GasCalorificValueRecord {
        const row = raw as Record<string, unknown>;
        return {
            id: Number(row.id),
            pricingZoneId: Number(row.pricing_zone_id),
            gasDay: dateString(row.gas_day),
            value: Number(row.value),
            unit: row.unit as GasCalorificValue['unit'],
            weighting: row.weighting as GasCalorificValue['weighting'],
            roundingRule:
                row.rounding_rule as GasCalorificValue['roundingRule'],
            revision: Number(row.revision),
            publishedAt: dateTimeString(row.published_at),
            sourceReference: String(row.source_reference),
            createdAt: dateTimeString(row.created_at)
        };
    }

    private static profileFromRow(raw: unknown): GasConversionProfile {
        const row = raw as Record<string, unknown>;
        return {
            id: Number(row.id),
            pricingZoneId: Number(row.pricing_zone_id),
            meteredUnit:
                row.metered_unit as GasConversionProfile['meteredUnit'],
            billedUnit: row.billed_unit as GasConversionProfile['billedUnit'],
            volumeState:
                row.volume_state as GasConversionProfile['volumeState'],
            correctionMode:
                row.correction_mode as GasConversionProfile['correctionMode'],
            correctionFactor: nullableNumber(row.correction_factor),
            metricFactor: nullableNumber(row.metric_factor),
            energyDivisor: Number(row.energy_divisor),
            revision: Number(row.revision),
            timezone: String(row.timezone),
            dayBoundary: String(row.day_boundary),
            sourceReference: String(row.source_reference),
            effectiveFrom: dateString(row.effective_from),
            effectiveTo:
                row.effective_to == null ? null : dateString(row.effective_to)
        };
    }
}
