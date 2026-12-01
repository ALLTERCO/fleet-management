// Stateless DB calls; EventJournal queues and batches rows on top of it
import {callMethod as pgCallMethod} from '@platform/database/PostgresProvider';

import {
    boundedIds,
    boundedLimit,
    decimalId,
    mapRow
} from '../../utils/aiAssistantEventJournalStore.util';

import type {
    DeviceJournalObservation,
    ResourceJournalObservation
} from '../../../public/types/aiAssistant.types';
import type {
    JournalPage,
    ReadJournalPageInput
} from '../../types/aiAssistantEventJournalStore.types';
import type {
    CallMethod,
    JournalPageDbRow
} from '../../types/aiAssistantEventJournalStoreAi.types';

async function readScopedPage(
    callMethod: CallMethod,
    input: ReadJournalPageInput
): Promise<JournalPage> {
    if (!input.organizationId || input.organizationId.length > 160) {
        throw new TypeError('organizationId is required');
    }
    const afterId = decimalId(input.afterId, 'afterId');
    const result = await callMethod('fm.fn_event_journal_read_scoped', {
        p_organization_id: input.organizationId,
        p_after_id: afterId ?? null,
        p_device_ids: boundedIds(input.deviceIds, 'deviceIds') ?? null,
        p_group_ids: boundedIds(input.groupIds, 'groupIds') ?? null,
        p_job_ids: boundedIds(input.jobIds, 'jobIds') ?? null,
        p_limit: boundedLimit(input.limit)
    });
    const page = (result?.rows?.[0] ?? {
        rows: [],
        next_after_id: afterId ?? '0',
        highwater_id: '0',
        pruned_through_id: '0',
        first_available_id: '1'
    }) as JournalPageDbRow;
    const dbRows = page.rows ?? [];
    const rows = dbRows.map(mapRow);
    const highwaterId = String(page.highwater_id);
    const prunedThroughId = String(page.pruned_through_id);
    const historyGap =
        afterId !== undefined && BigInt(afterId) < BigInt(prunedThroughId);
    return {
        rows,
        nextAfterId: String(page.next_after_id),
        highwaterId,
        gap: historyGap,
        ...(historyGap
            ? {firstAvailableId: String(page.first_available_id)}
            : {})
    };
}

async function appendDeviceRow(
    callMethod: CallMethod,
    input: DeviceJournalObservation
): Promise<string | undefined> {
    if (!input.organizationId || !input.deviceId || !input.eventType) {
        throw new TypeError(
            'organizationId, deviceId and eventType are required'
        );
    }
    const result = await callMethod('fm.fn_event_journal_append_device', {
        p_organization_id: input.organizationId,
        p_device_id: input.deviceId,
        p_event_type: input.eventType,
        p_user_id: input.userId ?? null,
        p_payload: input.payload ?? {},
        p_deduplication_key: input.deduplicationKey ?? null
    });
    const value = result?.rows?.[0];
    if (!value) return undefined;
    const id = Object.values(value)[0];
    return id === null || id === undefined ? undefined : String(id);
}

async function appendResourceRow(
    callMethod: CallMethod,
    input: ResourceJournalObservation
): Promise<string | undefined> {
    if (!input.organizationId || !input.resourceId || !input.eventType) {
        throw new TypeError(
            'organizationId, resourceId and eventType are required'
        );
    }
    const result = await callMethod('fm.fn_event_journal_append_resource', {
        p_organization_id: input.organizationId,
        p_resource_kind: input.resourceKind,
        p_resource_id: input.resourceId,
        p_event_type: input.eventType,
        p_user_id: input.userId ?? null,
        p_payload: input.payload ?? {},
        p_deduplication_key: input.deduplicationKey ?? null
    });
    const value = result?.rows?.[0];
    if (!value) return undefined;
    const id = Object.values(value)[0];
    return id === null || id === undefined ? undefined : String(id);
}

export function createEventJournal(callMethod: CallMethod = pgCallMethod) {
    return {
        readJournalPage(input: ReadJournalPageInput): Promise<JournalPage> {
            return readScopedPage(callMethod, input);
        },

        recordDeviceObservation(
            input: DeviceJournalObservation
        ): Promise<string | undefined> {
            return appendDeviceRow(callMethod, input);
        },

        recordResourceObservation(
            input: ResourceJournalObservation
        ): Promise<string | undefined> {
            return appendResourceRow(callMethod, input);
        },

        async prune(): Promise<void> {
            await callMethod('fm.fn_event_journal_prune', {});
        }
    };
}
