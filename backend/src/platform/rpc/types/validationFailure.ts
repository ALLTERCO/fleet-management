// The failure shape every params validator reports: today's field codes and
// the transport-agnostic error the RPC boundary turns into InvalidParams.

import {makeDomainError, type RpcErrorPayload} from './errors';

import type {JsonSchemaType} from '../../../types/api/_schema';

/**
 * Stable machine codes for validation failures — UI can switch on these
 * without parsing the human-readable `error` text.
 */
export type ValidationCode =
    | 'type'
    | 'const'
    | 'enum'
    | 'min'
    | 'max'
    | 'min_length'
    | 'max_length'
    | 'pattern'
    | 'min_items'
    | 'max_items'
    | 'min_properties'
    | 'max_properties'
    | 'max_bytes'
    | 'required'
    | 'additional_property'
    | 'any_of'
    | 'one_of'
    | 'all_of'
    | 'format'
    | 'date_invalid'
    | 'range_invalid';

export interface ValidationFailure {
    field: string;
    error: string;
    code: ValidationCode;
}

/**
 * Transport-agnostic validation error. The HTTP/WS transports convert
 * this to `RpcError.InvalidParams` at the boundary; pure library code
 * stays decoupled from `RpcError` so it can be reused without pulling
 * in config / plugin initialization.
 */
export class ValidationError extends Error {
    readonly payload: RpcErrorPayload;
    readonly failures: readonly ValidationFailure[];

    constructor(failures: readonly ValidationFailure[]) {
        const first = failures[0];
        super(
            first
                ? `validation failed at ${first.field}: ${first.error}`
                : 'validation failed'
        );
        this.name = 'ValidationError';
        this.failures = failures;
        this.payload = makeDomainError('ValidationFailed', {
            field: first?.field,
            details: failures
        });
    }
}

/** The JSON type name today's messages report for a value. */
export function typeOfValue(value: unknown): JsonSchemaType {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    const t = typeof value;
    if (t === 'number') return Number.isInteger(value) ? 'integer' : 'number';
    if (t === 'string' || t === 'boolean' || t === 'object') return t;
    return 'null';
}
