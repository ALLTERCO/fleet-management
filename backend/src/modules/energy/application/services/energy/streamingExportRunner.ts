/** Runs a validated COPY TO STDOUT through gzip into a file at constant memory */

import {once} from 'node:events';
import {createWriteStream} from 'node:fs';
import {pipeline} from 'node:stream/promises';
import {createGzip} from 'node:zlib';

import {csvRow} from '@contracts/csv';
import {withPooledClient} from '@platform/database/PostgresProvider';
import {parse as csvParse} from 'fast-csv';
import {to as copyTo} from 'pg-copy-streams';

import {
    toCopyStatement,
    toCopyStatementNoHeader
} from '../../utils/energyStreamingExport.util';
import {NEWLINE} from '../../utils/energyStreamingExportRunner.util';
import {pipeToGzipFile} from './streamingExport';

import type {PoolClient} from 'pg';
import type {GzipFileOptions} from '../../types/energyStreamingExport.types';

/** One repeatable-read transaction for all windows so later windows see the same snapshot */
export async function streamFormattedReportToGzip(input: {
    filePath: string;
    headerCols: readonly string[];
    windowSqls: readonly string[];
    totalsSql?: string;
    totalsLabel?: string;
    workMemMb?: number;
    onProgress?: (rows: number, bytes: number) => Promise<void> | void;
}): Promise<{bytesWritten: number; rowsWritten: number}> {
    const fileStream = createWriteStream(input.filePath);
    const gzip = createGzip();
    const fileDone = pipeline(gzip, fileStream);
    let rowsWritten = 0;
    const write = async (chunk: Buffer | string) => {
        if (!gzip.write(chunk)) await once(gzip, 'drain');
    };
    try {
        await write(`${csvRow(input.headerCols)}\n`);
        await withPooledClient(async (client) => {
            await client.query(
                'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY'
            );
            if (input.workMemMb !== undefined) {
                if (
                    !Number.isInteger(input.workMemMb) ||
                    input.workMemMb < 1 ||
                    input.workMemMb > 2_048
                ) {
                    throw new Error(
                        `invalid report work_mem: ${input.workMemMb}`
                    );
                }
                await client.query(
                    `SET LOCAL work_mem = '${input.workMemMb}MB'`
                );
            }
            for (const sql of input.windowSqls) {
                const source = client.query(
                    copyTo(toCopyStatementNoHeader(sql))
                );
                for await (const chunk of source as AsyncIterable<Buffer>) {
                    for (let i = 0; i < chunk.length; i++) {
                        if (chunk[i] === NEWLINE) rowsWritten++;
                    }
                    await write(chunk);
                }
                if (input.onProgress) {
                    await input.onProgress(
                        rowsWritten,
                        fileStream.bytesWritten
                    );
                }
            }
            if (input.totalsSql) {
                const res = await client.query(input.totalsSql as string);
                const row = res.rows?.[0] ?? {};
                const total = String(Object.values(row)[0] ?? '0');
                await write(`,${input.totalsLabel ?? 'Totals'},${total}\n`);
                rowsWritten++;
            }
        });
        gzip.end();
        await fileDone;
    } catch (error) {
        gzip.destroy(error as Error);
        fileStream.destroy(error as Error);
        await fileDone.catch(() => undefined);
        throw error;
    }
    return {bytesWritten: fileStream.bytesWritten, rowsWritten};
}

/** Stream a validated SELECT to a gzipped CSV via COPY at constant memory; returns bytes */
export async function streamSelectToGzipCsv(
    selectSql: string,
    filePath: string,
    options: GzipFileOptions = {}
): Promise<number> {
    const copySql = toCopyStatement(selectSql);
    return withPooledClient(async (client) => {
        const source = client.query(copyTo(copySql));
        return pipeToGzipFile(source, filePath, options);
    });
}

export async function streamSelectCsvRows(
    selectSql: string,
    onRow: (row: Record<string, string>) => Promise<void>
): Promise<void> {
    await withPooledClient(async (client) => {
        await streamSelectCsvRowsWithClient(client, selectSql, onRow);
    });
}

export async function streamSelectCsvRowsWithClient(
    client: PoolClient,
    selectSql: string,
    onRow: (row: Record<string, string>) => Promise<void>
): Promise<void> {
    const copySql = toCopyStatement(selectSql);
    const source = client.query(copyTo(copySql));
    const parser = source.pipe(csvParse({headers: true}));
    // .pipe() skips source errors; forward them so a failed COPY rejects instead of crashing
    source.on('error', (err) => {
        if (!parser.destroyed) parser.destroy(err as Error);
    });
    try {
        for await (const row of parser) {
            await onRow(row as Record<string, string>);
        }
    } catch (error) {
        source.destroy(error as Error);
        parser.destroy(error as Error);
        throw error;
    }
}
