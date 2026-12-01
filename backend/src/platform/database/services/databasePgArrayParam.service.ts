import {Injectable} from '@nestjs/common';
import {Client} from 'pg';

// node-pg turns each array param element into text, then runs two regex
// replaces on it, even for a number. Batch writes send arrays of thousands of
// numbers and ids, so that work is a large share of the main thread.

const NEEDS_ESCAPE = /["\\]/;

function quoted(text: string): string {
    if (!NEEDS_ESCAPE.test(text)) return `"${text}"`;
    return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// True when every element is a number, bigint, boolean or a string that needs
// no escape, so a native join gives the same text as the loop below.
function joinable(values: readonly unknown[]): boolean {
    for (let i = 0; i < values.length; i++) {
        const value = values[i];
        const type = typeof value;
        if (type === 'number' || type === 'bigint' || type === 'boolean')
            continue;
        if (type === 'string' && !NEEDS_ESCAPE.test(value as string)) continue;
        return false;
    }
    return values.length > 0;
}

// The exact text node-pg makes for a flat array of nulls, strings, numbers,
// bigints and booleans, so Postgres stores the same bytes. Anything else
// (dates, objects, nested arrays, buffers) returns undefined and pg encodes it.
export function pgArrayLiteral(values: readonly unknown[]): string | undefined {
    if (joinable(values)) return `{"${values.join('","')}"}`;
    let out = '{';
    for (let i = 0; i < values.length; i++) {
        if (i > 0) out += ',';
        const value = values[i];
        if (value === null || value === undefined) out += 'NULL';
        else if (typeof value === 'string') out += quoted(value);
        else if (
            typeof value === 'number' ||
            typeof value === 'bigint' ||
            typeof value === 'boolean'
        )
            out += `"${value}"`;
        else return undefined;
    }
    return `${out}}`;
}

export function encodeArrayParams(values: readonly unknown[]): unknown[] {
    return values.map((value) =>
        Array.isArray(value) ? (pgArrayLiteral(value) ?? value) : value
    );
}

// The pool's client class (pg-pool's `Client` option), so every statement and
// transaction on the pool sends its array params pre-encoded. Values inside a
// config object, and streams, go to pg unchanged.
/** What ArrayParamClient offers its takers. */
export interface ArrayParamClientContract
    extends Pick<ArrayParamClient, 'query'> {}

@Injectable()
export class ArrayParamClient
    extends Client
    implements ArrayParamClientContract
{
    override query(config: any, values?: any, callback?: any): any {
        return super.query(
            config,
            Array.isArray(values) ? encodeArrayParams(values) : values,
            callback
        );
    }
}
