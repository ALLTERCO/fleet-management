import type {JsonSchema} from '@contracts/_schema';

export const PAGE_LIMIT = 100;

export const METHOD_PAGE_INPUT_SCHEMA: JsonSchema = {
    type: 'object',
    additionalProperties: false,
    properties: {
        namespace: {type: 'string'},
        readOnly: {type: 'boolean'},
        cursor: {type: 'string'},
        limit: {type: 'integer', minimum: 1, maximum: PAGE_LIMIT}
    }
};

export const METHOD_PAGE_OUTPUT_SCHEMA = {
    type: 'object',
    required: ['items', 'total', 'nextCursor', 'catalogVersion'],
    properties: {
        items: {type: 'array', items: {type: 'object'}},
        total: {type: 'integer', minimum: 0},
        nextCursor: {type: ['string', 'null']},
        catalogVersion: {type: 'string'}
    }
};
