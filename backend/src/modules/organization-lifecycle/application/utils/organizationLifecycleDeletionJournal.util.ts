import {createHash} from 'node:crypto';

import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import type {JsonSchema} from '@contracts/_schema';
import type {DeletionRecord} from '../types/organizationLifecycleDeletionJournal.types';

export const MAX_RECORD_BYTES = 16 * 1024;

export const digest = (text: string) =>
    createHash('sha256').update(text).digest('hex');

const identifier: JsonSchema = {type: 'string', minLength: 1, maxLength: 120};

const uuid: JsonSchema = {type: 'string', format: 'uuid'};

const hash: JsonSchema = {type: 'string', pattern: '^[a-f0-9]{64}$'};

export function parseDeletionRecord(text: string): DeletionRecord {
    if (Buffer.byteLength(text) > MAX_RECORD_BYTES)
        throw new Error('deletion journal record too large');
    return validateOrThrow<DeletionRecord>(JSON.parse(text), {
        type: 'object',
        additionalProperties: false,
        required: [
            'schemaVersion',
            'deploymentId',
            'organizationId',
            'operationId',
            'generation',
            'scopeVersion',
            'requestedBy',
            'verifiedIssuer',
            'keyDigest',
            'intentDigest',
            'recoveryDigest',
            'requestedAt'
        ],
        properties: {
            schemaVersion: {type: 'integer', enum: [1]},
            deploymentId: identifier,
            organizationId: identifier,
            operationId: uuid,
            generation: uuid,
            scopeVersion: {type: 'integer', enum: [2]},
            requestedBy: identifier,
            verifiedIssuer: {type: 'string', minLength: 1, maxLength: 2048},
            keyDigest: hash,
            intentDigest: hash,
            recoveryDigest: hash,
            requestedAt: {type: 'string', format: 'date-time', maxLength: 40}
        }
    });
}
