// Pull pages go straight to PostgreSQL; the meter keeps history, so failed pages re-pull
import {DeviceConnectionFenceFacade} from '@modules/device-connection/public/facade/deviceConnection.fence.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {runAsDbWorkload} from '@platform/database/services/databaseDbWorkPriority.service';
import {
    type EmSyncPullPass,
    observeEmSyncWrite
} from '@platform/observability/services/emSyncStepMetrics';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {
    isDatabaseUnavailableError,
    isPermanentDataError
} from '@platform/shared/services/postgresErrorClass';

import {type EmSyncPageWrite} from '../../types/energyEmSyncPullAdmissionDevice.types';
import {METRIC} from '../../types/energyMetrics.types';
import {type CallDb} from '../../types/energyRollupServices.types';
import {
    hasOtherLease,
    splitEmSyncBlock
} from '../../utils/energyEmSyncCoalescer.util';
import {joinEmSyncBlocks} from '../../utils/energyEmSyncCoalescerDevice.util';
import {EnergyRollup} from '../energyRollup';
import {
    type EmSyncPullAdmission,
    EmSyncPullAdmissionService
} from './emSyncPullAdmission';

import type {EmSyncBlock} from '../../types/energyEmSyncCoalescer.types';

// Own lane (FM_DB_EMHISTORY_MAX_CONNECTIONS), so history never queues the push drainer.
const WORKLOAD = 'em-history';
// SQLSTATE disk_full: PostgreSQL could not extend a file.
const PG_DISK_FULL = '53100';

interface EmSyncPullWriterDeps {
    callDb: CallDb;
    maxRows: number;
    admission?: EmSyncPullAdmission;
    // The pass the page belongs to: times the connection wait and the write.
    pass?: EmSyncPullPass;
}

class PageWrite implements EmSyncPageWrite {
    readonly rows: number;
    #settled = false;

    constructor(
        readonly page: EmSyncBlock,
        readonly deps: EmSyncPullWriterDeps,
        readonly settle: (stored: boolean) => void,
        // The writer that took the page: it stores the batch and reports failures.
        private readonly writer: EmSyncPullWriter
    ) {
        this.rows = page.rows.p_ts.length;
    }

    // Never rejects: a fault fails unsettled pages and moves no bookmark, so the pass re-pulls
    async store(waiting: EmSyncPageWrite[]): Promise<void> {
        const batch: PageWrite[] = [this];
        try {
            takeWaiting(batch, waiting);
            // The row lock order; a stable sort keeps one channel in time order.
            batch.sort(
                (a, b) =>
                    a.page.cursor.device - b.page.cursor.device ||
                    a.page.cursor.channel - b.page.cursor.channel
            );
            await this.writer.storeBatch(batch);
        } catch (err) {
            for (const w of batch) {
                if (w.#settled) continue;
                this.writer.reportWriteFailure(w.page, err);
                w.#settled = true;
                w.settle(false);
            }
        }
    }

    finish(stored: boolean): void {
        this.#settled = true;
        this.settle(stored);
        // The call's time is sampled once per call, not once per page.
        this.deps.pass?.lap('write', false);
    }
}

// Once a channel page waits, its later pages wait: never store past an earlier page
function takeWaiting(batch: PageWrite[], waiting: EmSyncPageWrite[]): void {
    const head = batch[0];
    const leftBehind = new Set<string>();
    let rows = head.rows;
    for (let i = 0; i < waiting.length && rows < head.deps.maxRows; ) {
        const next = waiting[i];
        if (
            next instanceof PageWrite &&
            !leftBehind.has(channelOf(next)) &&
            joins(batch, rows, next)
        ) {
            batch.push(next);
            rows += next.rows;
            waiting.splice(i, 1);
        } else {
            if (next instanceof PageWrite) leftBehind.add(channelOf(next));
            i++;
        }
    }
}

function channelOf(w: PageWrite): string {
    return `${w.page.cursor.device}:${w.page.cursor.channel}`;
}

// One lease per device, so a stale connection's page never fences a newer one
function joins(
    batch: readonly PageWrite[],
    rows: number,
    next: PageWrite
): boolean {
    const head = batch[0];
    return (
        next.deps.callDb === head.deps.callDb &&
        next.deps.maxRows === head.deps.maxRows &&
        next.page.rows.p_source === head.page.rows.p_source &&
        rows + next.rows <= head.deps.maxRows &&
        !hasOtherLease(
            batch.map((w) => w.page.cursor),
            next.page.cursor
        )
    );
}

// Disk-full or database loss fails all pages alike; other resource errors may be one page
function failsEveryPage(error: unknown): boolean {
    const code = (error as {code?: unknown} | null)?.code;
    const resource =
        typeof code === 'string' &&
        code.startsWith('53') &&
        code !== PG_DISK_FULL;
    return isDatabaseUnavailableError(error) && !resource;
}

/** What EmSyncPullWriter offers its takers. */
interface EmSyncPullWriterContract
    extends Pick<
        EmSyncPullWriter,
        'emSyncPullDiskFull' | 'writeEmSyncPullPage'
    > {}

@Injectable()
export class EmSyncPullWriter implements EmSyncPullWriterContract {
    private readonly logger = getLogger('em-sync-pull');

    private diskFullUntilMs = 0;

    public constructor(
        private readonly pullAdmission: EmSyncPullAdmissionService,
        private readonly energyRollup: EnergyRollup,
        private readonly connectionFence: DeviceConnectionFenceFacade,
        private readonly recorder: ObservabilityRecorder
    ) {}

    // True while history pulls hold off after a write found the database disk full.
    emSyncPullDiskFull(nowMs = Date.now()): boolean {
        return nowMs < this.diskFullUntilMs;
    }

    // false stops the pull pass so the bookmark never passes a page not in the database
    writeEmSyncPullPage(
        page: EmSyncBlock,
        deps: EmSyncPullWriterDeps
    ): Promise<boolean> {
        // The lease that received the page, not one bound while it waits.
        const fence =
            page.cursor.fence ??
            this.connectionFence.deviceFenceById(page.cursor.device);
        const admission =
            deps.admission ?? this.pullAdmission.getEmSyncPullAdmission();
        return new Promise((settle) => {
            admission.write(
                new PageWrite(
                    {rows: page.rows, cursor: {...page.cursor, fence}},
                    deps,
                    settle,
                    this
                )
            );
        });
    }

    // A page that took a free connection stores its batch through here.
    public async storeBatch(batch: PageWrite[]): Promise<void> {
        for (const w of batch) w.deps.pass?.lap('write_wait');
        const [head] = batch;
        if (head.rows > head.deps.maxRows)
            head.finish(await this.storePieces(head));
        else await this.storeTogether(batch);
    }

    // A page larger than the cap, piece by piece; a failed piece stops the rest.
    private async storePieces(w: PageWrite): Promise<boolean> {
        for (const piece of splitEmSyncBlock(w.page, w.deps.maxRows)) {
            try {
                await this.callWrite([piece], w);
            } catch (err) {
                this.reportWriteFailure(piece, err);
                return false;
            }
        }
        return true;
    }

    // A failed call commits nothing; halves retry apart so one bad page fails only its pass
    private async storeTogether(batch: PageWrite[]): Promise<void> {
        try {
            await this.callWrite(
                batch.map((w) => w.page),
                batch[0]
            );
        } catch (err) {
            if (batch.length === 1 || failsEveryPage(err)) {
                for (const w of batch) {
                    this.reportWriteFailure(w.page, err);
                    w.finish(false);
                }
                return;
            }
            const half = Math.ceil(batch.length / 2);
            await this.storeTogether(batch.slice(0, half));
            await this.storeTogether(batch.slice(half));
            return;
        }
        for (const w of batch) w.finish(true);
    }

    private async callWrite(
        blocks: readonly EmSyncBlock[],
        head: PageWrite
    ): Promise<void> {
        const {rows, cursors} = joinEmSyncBlocks(blocks);
        const started = performance.now();
        try {
            await runAsDbWorkload(WORKLOAD, () =>
                this.energyRollup.appendEmStatsSyncedBatch(rows, cursors, {
                    callDb: head.deps.callDb
                })
            );
        } finally {
            const link = head.deps.pass?.link;
            if (link) {
                observeEmSyncWrite(link, (performance.now() - started) / 1000);
            }
        }
        this.recorder.incrementCounter(
            METRIC.emSyncPullRowsWritten,
            rows.p_ts.length
        );
    }

    // A value PostgreSQL rejects fails every retry, so it is an error; outages heal later
    public reportWriteFailure(piece: EmSyncBlock, error: unknown): void {
        this.recorder.incrementCounter(METRIC.emSyncPullWriteFailures);
        if ((error as {code?: unknown} | null)?.code === PG_DISK_FULL) {
            // More history only fills the disk live writes need; hold off for the longest failure backoff.
            this.diskFullUntilMs =
                Date.now() + tuning.energy.emSyncFailBackoffMaxS * 1000;
        }
        const log = isPermanentDataError(error)
            ? this.logger.error
            : this.logger.warn;
        log.call(
            this.logger,
            'em-sync pull page not stored device=%d channel=%d rows=%d first_ts=%d: %s',
            piece.cursor.device,
            piece.cursor.channel,
            piece.rows.p_ts.length,
            piece.rows.p_ts[0] ?? piece.cursor.created,
            error
        );
    }
}
