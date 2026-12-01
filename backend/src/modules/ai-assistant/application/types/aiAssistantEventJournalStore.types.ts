import type {OperationJobKind} from '@contracts/job';

export interface JournalRow {
    id: string;
    eventType: string;
    resourceKind: JournalResourceKind;
    resourceId: string;
    jobId?: string;
    deviceIds: string[];
    jobKind?: OperationJobKind;
    userId?: string;
    payload: Record<string, unknown>;
    timestamp: string;
}

/** Reads one page of a tenant's journal; the reader createEventJournal builds. */
export type ReadJournalPage = (
    input: ReadJournalPageInput
) => Promise<JournalPage>;

export type JournalResourceKind = 'device' | 'group' | 'job' | 'job-unit';

export interface ReadJournalPageInput {
    organizationId: string;
    afterId?: string;
    deviceIds?: string[];
    groupIds?: string[];
    jobIds?: string[];
    limit?: number;
}

export interface JournalPage {
    rows: JournalRow[];
    nextAfterId: string;
    highwaterId: string;
    gap: boolean;
    firstAvailableId?: string;
}
