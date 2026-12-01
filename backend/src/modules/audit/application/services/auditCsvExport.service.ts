import crypto from 'node:crypto';
import fs from 'node:fs';
import fsAsync from 'node:fs/promises';
import path from 'node:path';
import {finished} from 'node:stream/promises';

import {csvRow} from '@contracts/csv';
import {Injectable} from '@nestjs/common';
import {AUDIT_EXPORTS_PATH} from '@platform/config/paths';
import {tuning} from '@platform/config/tuning';
import {captureStreamError} from '@platform/shared/services/faultGuard';
import {bestEffort} from '@platform/shared/services/fireAndForget';

import {AuditCsvExports} from '../types/audit.interfaces';
import {
    formatAuditRowsAsCsv,
    planExportPages
} from '../utils/auditExportCsv.util';
import {bindAuditExportOwner} from './auditExportTicket.service';
import {query} from './auditQuery.service';

import type {AuditEventType} from '../../public/types/audit.types';
import type {AuditCsvExportInput} from '../types/audit.interfaces';

const CSV_HEADERS: readonly string[] = [
    'timestamp',
    'event_type',
    'username',
    'device_id',
    'method',
    'success',
    'error',
    'ip_address',
    'params'
];

interface AuditRowsQuery {
    organizationId: string | null;
    from: Date;
    to: Date;
    eventTypes?: AuditEventType[];
}

/** Writes audit.Export's CSV file into AUDIT_EXPORTS_PATH and binds its owner. */
@Injectable()
export class AuditCsvExportService implements AuditCsvExports {
    public async write(
        input: AuditCsvExportInput
    ): Promise<{filename: string; rows: number}> {
        // 8-char hex nonce makes the filename collision-resistant when
        // two exports land in the same millisecond.
        const nonce = crypto.randomBytes(4).toString('hex');
        const filename = `audit-log-${input.tenantSegment}-${input.timestamp}-${nonce}.csv`;
        const rows = await this.writeFile(
            path.join(AUDIT_EXPORTS_PATH, filename),
            input
        );
        // Bind export → owner so the download routes can refuse cross-
        // tenant pulls. AUDIT_EXPORTS_PATH is a shared directory, so a
        // filename alone is not enough to authorise.
        await bindAuditExportOwner(filename, input.ownerId);
        return {filename, rows};
    }

    // A failed write removes the partial file and rethrows.
    private async writeFile(
        filePath: string,
        input: AuditCsvExportInput
    ): Promise<number> {
        const csvStream = fs.createWriteStream(filePath, {encoding: 'utf-8'});
        // Capture async fd errors (e.g. disk full) so they surface at the next
        // await instead of crashing the process during a DB paging gap.
        const throwIfWriteFailed = captureStreamError(
            csvStream,
            'audit-export-write'
        );
        try {
            await this.writeCsvChunk(csvStream, `${csvRow(CSV_HEADERS)}\n`);
            const rowCount = await this.streamAuditRowsToCsv(csvStream, {
                organizationId: input.organizationScope(),
                from: input.from,
                to: input.to,
                eventTypes: input.eventTypes
            });
            throwIfWriteFailed();
            csvStream.end();
            await finished(csvStream);
            return rowCount;
        } catch (error) {
            csvStream.destroy();
            await bestEffort(
                'unlink.audit-download-temp',
                fsAsync.unlink(filePath)
            );
            throw error;
        }
    }

    // Pages through the audit query in fixed-size batches, writing each
    // row to the supplied stream and returning the total row count. Caller
    // owns stream lifecycle (open + close + error cleanup).
    private async streamAuditRowsToCsv(
        stream: fs.WriteStream,
        rowsQuery: AuditRowsQuery
    ): Promise<number> {
        let rowCount = 0;
        const pages = planExportPages(
            tuning.audit.exportMaxRows,
            tuning.audit.exportBatchSize
        );
        for (const {offset, limit} of pages) {
            const rows = await query({...rowsQuery, limit, offset});
            if (rows.length === 0) break;
            await this.writeCsvChunk(stream, formatAuditRowsAsCsv(rows));
            rowCount += rows.length;
            if (rows.length < limit) break;
        }
        return rowCount;
    }

    private async writeCsvChunk(
        stream: fs.WriteStream,
        chunk: string
    ): Promise<void> {
        if (stream.write(chunk)) return;
        await new Promise<void>((resolve, reject) => {
            const onDrain = (): void => {
                stream.off('error', onError);
                resolve();
            };
            const onError = (error: Error): void => {
                stream.off('drain', onDrain);
                reject(error);
            };
            stream.once('drain', onDrain);
            stream.once('error', onError);
        });
    }
}
