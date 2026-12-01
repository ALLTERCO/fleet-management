export interface EpochClaimResult {
    claimed: boolean;
    epoch: number;
    previousOwner: string | null;
    reason: string | null;
}
