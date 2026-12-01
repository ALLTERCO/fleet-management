import {type SqlStateMap} from '@platform/rpc/types/dbErrors.js';
import {DomainError} from '@platform/shared/errors/domainError';

// CHECK refusal stays a validation error naming the rule; others go via translatePgError
export const PROFILE_WRITE_SQLSTATES: SqlStateMap = {
    checkViolation: (constraint) =>
        constraint === 'gas_conversion_unit_definition_chk'
            ? 'GasUnitDefinitionMismatch'
            : 'ValidationFailed'
};

export function nullablePositive(value: unknown): number | null {
    if (value == null) return null;
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : null;
}

export function pageQuery(query: Record<string, unknown>): {
    limit?: number;
    beforeId?: number;
} {
    return {
        limit: typeof query.limit === 'number' ? query.limit : undefined,
        beforeId:
            typeof query.beforeId === 'number' ? query.beforeId : undefined
    };
}

export function requireIsoDate(value: unknown, field: string): void {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw DomainError.invalidParams(`${field} must be a YYYY-MM-DD date.`);
    }
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value
    ) {
        throw DomainError.invalidParams(
            `${field} must be a real calendar date.`
        );
    }
}

export function requireDateTime(value: unknown, field: string): void {
    if (
        typeof value !== 'string' ||
        !value.includes('T') ||
        !Number.isFinite(Date.parse(value))
    ) {
        throw DomainError.invalidParams(`${field} must be an ISO date-time.`);
    }
}
