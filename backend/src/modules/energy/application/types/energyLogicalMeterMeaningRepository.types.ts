import type {
    EnergyApplyLogicalMeterMeaningChangeResponse,
    EnergyListLogicalMeterMeaningHistoryResponse,
    EnergyListLogicalMeterMeaningReviewQueueParams,
    EnergyListLogicalMeterMeaningReviewQueueResponse,
    EnergyLogicalMeterMeaning,
    EnergyLogicalMeterMeaningChangeImpact,
    EnergyPreviewLogicalMeterMeaningChangeParams,
    EnergyPreviewLogicalMeterMeaningChangeResponse
} from '@contracts/energy';

export interface LogicalMeterMeaningPreviewDraft {
    current: EnergyLogicalMeterMeaning;
    proposed: EnergyLogicalMeterMeaning;
    affected: EnergyLogicalMeterMeaningChangeImpact;
    eligible: boolean;
    ineligibilityReasons: EnergyPreviewLogicalMeterMeaningChangeResponse['ineligibilityReasons'];
    impactFingerprint: string;
}

export interface LogicalMeterMeaningImpactSnapshot {
    impact: EnergyLogicalMeterMeaningChangeImpact;
    fingerprint: string;
}

export interface LogicalMeterMeaningRepository {
    listReviewQueue(
        organizationId: string,
        params: EnergyListLogicalMeterMeaningReviewQueueParams,
        accessibleMeterIds: readonly number[]
    ): Promise<EnergyListLogicalMeterMeaningReviewQueueResponse>;
    listHistory(
        organizationId: string,
        meterId: number,
        limit: number,
        beforeRevision?: number
    ): Promise<EnergyListLogicalMeterMeaningHistoryResponse>;
    getAt(
        organizationId: string,
        meterId: number,
        at: string
    ): Promise<EnergyLogicalMeterMeaning | null>;
    impact(
        organizationId: string,
        meterId: number,
        from: string,
        to: string | null
    ): Promise<LogicalMeterMeaningImpactSnapshot>;
    savePreview(
        organizationId: string,
        params: EnergyPreviewLogicalMeterMeaningChangeParams,
        draft: LogicalMeterMeaningPreviewDraft,
        requestedBy: string | null
    ): Promise<EnergyPreviewLogicalMeterMeaningChangeResponse>;
    apply(
        organizationId: string,
        params: {previewId: number; meterId: number; expectedRevision: number},
        affected: LogicalMeterMeaningImpactSnapshot,
        appliedBy: string | null
    ): Promise<EnergyApplyLogicalMeterMeaningChangeResponse>;
    previewImpactWindow(
        organizationId: string,
        previewId: number,
        meterId: number
    ): Promise<{from: string; to: string | null} | null>;
}
