import {callMethod as pgCallMethod} from '@platform/database/PostgresProvider';

import type {OperationJobKind} from '@contracts/job';
import type {JournalResourceKind} from './aiAssistantEventJournalStore.types';

export interface JournalDbRow {
    id: string | number;
    event_type: string;
    resource_kind: JournalResourceKind;
    resource_id: string;
    job_id: string | null;
    device_ids: string[] | null;
    job_kind: OperationJobKind | null;
    user_id: string | null;
    payload: Record<string, unknown> | null;
    occurred_at: string | Date;
}

export interface JournalPageDbRow {
    rows: JournalDbRow[];
    next_after_id: string | number;
    highwater_id: string | number;
    pruned_through_id: string | number;
    first_available_id: string | number;
}

export type CallMethod = typeof pgCallMethod;
