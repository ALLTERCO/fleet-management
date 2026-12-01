import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';

import type {
    BulkAcceptJobRecord,
    BulkAcceptJobStorePort
} from '@platform/redis/ports';

/** What DeviceConnectionBulkAcceptNullPortsService offers its takers. */
interface BulkAcceptNullPortsContract
    extends Pick<
        DeviceConnectionBulkAcceptNullPortsService,
        'nullBulkAcceptJobStore' | 'resetNullBulkAcceptJobsForTests'
    > {}

@Injectable()
export class DeviceConnectionBulkAcceptNullPortsService
    implements BulkAcceptNullPortsContract
{
    private readonly nullBulkAcceptJobs = new Map<
        string,
        BulkAcceptJobRecord
    >();
    private readonly nullBulkAcceptCancels = new Set<string>();
    readonly nullBulkAcceptJobStore: BulkAcceptJobStorePort = {
        set: async (record: BulkAcceptJobRecord): Promise<void> => {
            this.nullBulkAcceptJobs.set(
                this.bulkAcceptMapKey(record.organizationId, record.jobId),
                this.copyJob(record)
            );
        },
        recordProgress: async (ref, progress): Promise<void> => {
            const key = this.bulkAcceptMapKey(ref.organizationId, ref.jobId);
            const record = this.nullBulkAcceptJobs.get(key);
            if (!record) return;
            record.processed += progress.processed;
            record.accepted += progress.accepted;
            record.failed.push(...progress.failed);
            record.updatedAt = progress.updatedAt;
        },
        get: async (
            organizationId: string,
            jobId: string
        ): Promise<BulkAcceptJobRecord | null> => {
            const record = this.nullBulkAcceptJobs.get(
                this.bulkAcceptMapKey(organizationId, jobId)
            );
            return record ? this.copyJob(record) : null;
        },
        markCancel: async (
            organizationId: string,
            jobId: string
        ): Promise<void> => {
            this.nullBulkAcceptCancels.add(
                this.bulkAcceptMapKey(organizationId, jobId)
            );
        },
        isCancelRequested: async (
            organizationId: string,
            jobId: string
        ): Promise<boolean> => {
            return this.nullBulkAcceptCancels.has(
                this.bulkAcceptMapKey(organizationId, jobId)
            );
        }
    };
    private bulkAcceptMapKey(organizationId: string, jobId: string): string {
        return `${organizationId}:${jobId}`;
    }
    // Snapshot, including failed[], so a read mid-run can't observe later mutation.
    private copyJob(record: BulkAcceptJobRecord): BulkAcceptJobRecord {
        return {...record, failed: [...record.failed]};
    }
    resetNullBulkAcceptJobsForTests(): void {
        this.nullBulkAcceptJobs.clear();
        this.nullBulkAcceptCancels.clear();
    }

    constructor(parts: NullPortParts) {
        parts.register({
            nullBulkAcceptJobStore: this.nullBulkAcceptJobStore,
            resetNullBulkAcceptJobsForTests:
                this.resetNullBulkAcceptJobsForTests.bind(this)
        });
    }
}
