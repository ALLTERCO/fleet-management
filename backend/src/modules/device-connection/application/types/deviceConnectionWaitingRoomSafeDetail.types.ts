export interface IngressSafeDetailInput {
    reportedExternalId: string;
    requestSummary: Record<string, unknown>;
    rawData: Buffer;
    maxBytes: number;
}
