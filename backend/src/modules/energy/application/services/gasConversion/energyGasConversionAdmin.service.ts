import {
    GAS_CV_LIST_SCHEMA,
    GAS_PROFILE_LIST_SCHEMA,
    GAS_ZONE_LIST_SCHEMA
} from '@contracts/gasConversion.js';
import {Injectable} from '@nestjs/common';
import {translatePgError} from '@platform/rpc/types/dbErrors.js';
import RpcError from '@platform/rpc/types/RpcError.js';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow.js';
import {DomainError} from '@platform/shared/errors/domainError';
import {isValidTimezone} from '@platform/shared/services/isoData.js';

import {GasConversionRepository} from '../../../adapters/repositories/gasConversionRepository.js';
import {
    nullablePositive,
    PROFILE_WRITE_SQLSTATES,
    pageQuery,
    requireDateTime,
    requireIsoDate
} from '../../utils/energyGasConversionAdmin.util';

import type {
    GasCvSchemaDto,
    GasProfileSchemaDto,
    GasZoneSchemaDto
} from '@contracts/gasConversion.params.dto';
import type {Caller} from '@platform/rpc/Caller.js';

/** What EnergyGasConversionAdminService offers its takers. */
interface EnergyGasConversionAdminServiceContract
    extends Pick<
        EnergyGasConversionAdminService,
        | 'upsertZone'
        | 'upsertProfile'
        | 'addCalorificValue'
        | 'listZones'
        | 'listProfiles'
        | 'listCalorificValues'
    > {}

/** The gas conversion admin work behind the gasConversion.* RPC methods: validate, then read or write through the repository. */
@Injectable()
export class EnergyGasConversionAdminService
    implements EnergyGasConversionAdminServiceContract
{
    constructor(private readonly repository: GasConversionRepository) {}

    private org(sender: Caller): string {
        const org = sender.getOrganizationId();
        if (!org) throw RpcError.Unauthorized();
        return org;
    }

    async upsertZone(payload: GasZoneSchemaDto, sender: Caller) {
        if (!isValidTimezone(String(payload.timezone)))
            throw DomainError.invalidParams(
                'timezone must be a valid IANA zone'
            );
        return {
            id: await this.repository.upsertZone(this.org(sender), payload)
        };
    }

    async upsertProfile(payload: GasProfileSchemaDto, sender: Caller) {
        requireIsoDate(payload.effectiveFrom, 'effectiveFrom');
        if (payload.effectiveTo != null) {
            requireIsoDate(payload.effectiveTo, 'effectiveTo');
        }
        const corrected = payload.volumeState === 'corrected';
        const correctionFactor = nullablePositive(payload.correctionFactor);
        if (
            (corrected &&
                (payload.correctionMode !== 'none' ||
                    correctionFactor !== null)) ||
            (!corrected &&
                (payload.correctionMode === 'none' ||
                    correctionFactor === null))
        ) {
            throw DomainError.invalidParams(
                'Corrected volume requires mode none and no correction factor; uncorrected volume requires an explicit mode and positive factor.'
            );
        }
        const metricFactor = nullablePositive(payload.metricFactor);
        if (
            (payload.meteredUnit === 'm3' && metricFactor !== null) ||
            (payload.meteredUnit !== 'm3' && metricFactor === null)
        ) {
            throw DomainError.invalidParams(
                'm3 profiles must not set a metric factor; ft3/ccf profiles require an explicit positive conversion-to-m3 factor.'
            );
        }
        if (
            typeof payload.effectiveTo === 'string' &&
            payload.effectiveTo <= String(payload.effectiveFrom)
        ) {
            throw DomainError.invalidParams(
                'effectiveTo is an exclusive date and must be after effectiveFrom.'
            );
        }
        const org = this.org(sender);
        try {
            return {
                id: await this.repository.upsertProfile(org, payload)
            };
        } catch (err) {
            throw translatePgError(
                err,
                'gas conversion profile upsert',
                PROFILE_WRITE_SQLSTATES
            );
        }
    }

    async addCalorificValue(payload: GasCvSchemaDto, sender: Caller) {
        requireIsoDate(payload.gasDay, 'gasDay');
        requireDateTime(payload.publishedAt, 'publishedAt');
        return {
            id: await this.repository.addCalorificValue(
                this.org(sender),
                payload
            )
        };
    }

    async listZones(params: unknown, sender: Caller) {
        const query = validateOrThrow<Record<string, unknown>>(
            params,
            GAS_ZONE_LIST_SCHEMA
        );
        return this.repository.listZones({
            orgId: this.org(sender),
            ...pageQuery(query)
        });
    }

    async listProfiles(params: unknown, sender: Caller) {
        const query = validateOrThrow<Record<string, unknown>>(
            params,
            GAS_PROFILE_LIST_SCHEMA
        );
        return this.repository.listAdminProfiles({
            orgId: this.org(sender),
            deviceExternalId:
                typeof query.deviceExternalId === 'string'
                    ? query.deviceExternalId
                    : undefined,
            channel:
                typeof query.channel === 'number' ? query.channel : undefined,
            ...pageQuery(query)
        });
    }

    async listCalorificValues(params: unknown, sender: Caller) {
        const query = validateOrThrow<Record<string, unknown>>(
            params,
            GAS_CV_LIST_SCHEMA
        );
        if (query.gasDayFrom != null) {
            requireIsoDate(query.gasDayFrom, 'gasDayFrom');
        }
        if (query.gasDayTo != null) {
            requireIsoDate(query.gasDayTo, 'gasDayTo');
        }
        if (
            typeof query.gasDayFrom === 'string' &&
            typeof query.gasDayTo === 'string' &&
            query.gasDayTo < query.gasDayFrom
        ) {
            throw DomainError.invalidParams(
                'gasDayTo must be on or after gasDayFrom.'
            );
        }
        return this.repository.listCalorificValues({
            orgId: this.org(sender),
            pricingZoneId:
                typeof query.pricingZoneId === 'number'
                    ? query.pricingZoneId
                    : undefined,
            gasDayFrom:
                typeof query.gasDayFrom === 'string'
                    ? query.gasDayFrom
                    : undefined,
            gasDayTo:
                typeof query.gasDayTo === 'string' ? query.gasDayTo : undefined,
            ...pageQuery(query)
        });
    }
}
