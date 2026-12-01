import type {Paging} from './aiAssistantReadEnvelope.types';

/** Top-level result fields that carry text Fleet did not write. */
export interface UntrustedMarker {
    fields: string[];
    notice: string;
}

export interface Envelope {
    method: string;
    untrusted?: UntrustedMarker;
    result: unknown;
    truncated: boolean;
    rowLimit: number;
    // Set only when a row cap cut an offset-paged list; pass it back to fetch the next page
    nextCursor?: string;
    evidence: {type: 'method'; id: string}[];
}

export interface EnvelopeOptions {
    paging?: Paging;
}
