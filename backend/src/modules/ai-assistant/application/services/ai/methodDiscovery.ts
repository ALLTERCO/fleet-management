import {createHash} from 'node:crypto';

import {Inject, Injectable} from '@nestjs/common';

import {McpError} from '../../types/aiAssistantMcp.error';
import {PAGE_LIMIT} from '../../utils/aiAssistantMethodDiscovery.util';
import {McpPolicy} from './mcpPolicy';

import type {CatalogEntry} from '../../types/aiAssistantMcpPolicy.types';

interface MethodPage {
    items: CatalogEntry[];
    total: number;
    nextCursor: string | null;
    catalogVersion: string;
}

/** What the MCP server needs from method discovery. */
interface MethodLister {
    listMethods(
        input?: Record<string, unknown>,
        catalog?: readonly CatalogEntry[]
    ): MethodPage;
}

@Injectable()
export class MethodDiscovery implements MethodLister {
    // Token is named because the stdio docs script loads this via tsx, which emits no param types
    public constructor(@Inject(McpPolicy) private readonly policy: McpPolicy) {}

    public listMethods(
        input: Record<string, unknown> = {},
        catalog: readonly CatalogEntry[] = this.policy.readCatalog().methods
    ): MethodPage {
        const {namespace, readOnly, limit = 25} = input;
        if (
            Object.keys(input).some(
                (key) =>
                    !['namespace', 'readOnly', 'limit', 'cursor'].includes(key)
            ) ||
            (namespace !== undefined && typeof namespace !== 'string') ||
            (readOnly !== undefined && typeof readOnly !== 'boolean') ||
            typeof limit !== 'number' ||
            !Number.isInteger(limit) ||
            limit < 1 ||
            limit > PAGE_LIMIT
        ) {
            throw new McpError(
                'invalid_params',
                'Invalid method page parameters',
                {tool: 'list_methods'}
            );
        }
        const filter =
            typeof namespace === 'string' ? namespace.trim().toLowerCase() : '';
        const all = [...catalog].sort((a, b) => a.id.localeCompare(b.id));
        const catalogVersion = createHash('sha256')
            .update(JSON.stringify(all))
            .digest('hex');
        const fingerprint = createHash('sha256')
            .update(JSON.stringify([catalogVersion, filter, readOnly ?? null]))
            .digest('hex');
        const matches = all.filter(
            (entry) =>
                (!filter || entry.namespace.toLowerCase() === filter) &&
                (readOnly === undefined ||
                    entry.safety.readOnlyHint === readOnly)
        );
        return this.page({
            matches,
            cursor: input.cursor,
            limit,
            fingerprint,
            catalogVersion
        });
    }

    // One page of the sorted matches, from the cursor's offset.
    private page({
        matches,
        cursor,
        limit,
        fingerprint,
        catalogVersion
    }: {
        matches: CatalogEntry[];
        cursor: unknown;
        limit: number;
        fingerprint: string;
        catalogVersion: string;
    }): MethodPage {
        const offset = MethodDiscovery.cursorOffset(cursor, fingerprint);
        if (offset > 0 && offset >= matches.length)
            return MethodDiscovery.invalidCursor();
        const items = matches.slice(offset, offset + limit);
        const next = offset + items.length;
        return {
            items,
            total: matches.length,
            catalogVersion,
            nextCursor:
                next < matches.length
                    ? Buffer.from(`1:${fingerprint}:${next}`).toString(
                          'base64url'
                      )
                    : null
        };
    }

    private static invalidCursor(): never {
        throw new McpError('invalid_params', 'Invalid or stale method cursor', {
            tool: 'list_methods'
        });
    }

    private static cursorOffset(value: unknown, fingerprint: string): number {
        if (value === undefined) return 0;
        if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
            return MethodDiscovery.invalidCursor();
        }
        const decoded = Buffer.from(value, 'base64url').toString('utf8');
        if (Buffer.from(decoded).toString('base64url') !== value) {
            return MethodDiscovery.invalidCursor();
        }
        const [version, hash, offset, extra] = decoded.split(':');
        const number = Number(offset);
        if (
            version !== '1' ||
            hash !== fingerprint ||
            extra !== undefined ||
            !/^[1-9]\d*$/.test(offset ?? '') ||
            !Number.isSafeInteger(number)
        ) {
            return MethodDiscovery.invalidCursor();
        }
        return number;
    }
}
