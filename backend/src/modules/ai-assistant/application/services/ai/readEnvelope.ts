// Bounds fm_read output: redact secrets, cap rows and bytes, wrap in an evidence envelope

import {tuning} from '@platform/config/tuning';
import {redactSecrets} from '@platform/shared/utils/secretRedaction';

import {
    countedRows,
    encodeCursor,
    halveRows,
    referenceKeys,
    untrustedMarker
} from '../../utils/aiAssistantReadEnvelope.util';

import type {Paging} from '../../types/aiAssistantReadEnvelope.types';
import type {
    Envelope,
    EnvelopeOptions
} from '../../types/aiAssistantReadEnvelopeAi.types';

// Trim the first array found to MAX_ROWS, then hard-cap the whole envelope by bytes
export function buildReadEnvelope(
    method: string,
    rawResult: unknown,
    pagingOrOptions?: Paging | EnvelopeOptions
): Envelope {
    const options: EnvelopeOptions =
        pagingOrOptions && 'pageable' in pagingOrOptions
            ? {paging: pagingOrOptions}
            : (pagingOrOptions ?? {});
    const paging = options.paging;
    const maxRows = tuning.mcp.readMaxRows;
    const maxBytes = tuning.mcp.readMaxBytes;
    // Public reference IDs must remain usable without exposing credential values.
    const redacted = redactSecrets(rawResult, new Set(referenceKeys(method)));
    let rowTruncated = false;
    let result = redacted;

    if (redacted && typeof redacted === 'object' && !Array.isArray(redacted)) {
        const obj = redacted as Record<string, unknown>;
        for (const [key, val] of Object.entries(obj)) {
            if (Array.isArray(val) && val.length > maxRows) {
                obj[key] = val.slice(0, maxRows);
                rowTruncated = true;
            }
        }
        result = obj;
    } else if (Array.isArray(redacted) && redacted.length > maxRows) {
        result = redacted.slice(0, maxRows);
        rowTruncated = true;
    }

    // Over the byte cap drop rows until it fits; a replacement note left the agent no data
    let byteTruncated = false;
    let keptRows = countedRows(result);
    while (JSON.stringify(result).length > maxBytes) {
        const trimmed = halveRows(result);
        if (!trimmed) break; // nothing list-shaped left to give back
        result = trimmed;
        byteTruncated = true;
        keptRows = countedRows(result);
    }
    // A single oversized object with no list cannot be trimmed by rows; say so instead
    let fleetNote = false;
    if (JSON.stringify(result).length > maxBytes) {
        fleetNote = true;
        result = {
            note: 'result exceeded the byte limit and has no list to page; narrow the query',
            bytes: JSON.stringify(result).length,
            limit: maxBytes
        };
        byteTruncated = true;
        keptRows = 0;
    }

    const truncated = rowTruncated || byteTruncated;
    // Resume where rows actually stopped (fewer than maxRows after a byte trim)
    const nextCursor =
        truncated && paging?.pageable && keptRows > 0
            ? encodeCursor(paging.offset + keptRows)
            : undefined;

    return {
        method,
        ...(nextCursor ? {nextCursor} : {}),
        // Before the data, so the notice is read first.
        ...(fleetNote ? {} : untrustedMarker({result})),
        result,
        truncated,
        rowLimit: maxRows,
        evidence: [{type: 'method', id: method}]
    };
}
