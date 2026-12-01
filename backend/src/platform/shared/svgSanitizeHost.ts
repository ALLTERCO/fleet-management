// Runs the SVG sanitizer on a worker thread with a deadline and a slot limit. The
// sanitizer parses the whole document into a DOM, and a hostile file inside
// the size cap (deep nesting, millions of nodes) otherwise holds the event
// loop for seconds to minutes.

import fsSync from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';

import {Injectable} from '@nestjs/common';

import RpcError from '../rpc/types/RpcError';
import {getLogger} from './services/logging/logger';
import {SVG_MAX_BYTES, SVG_REJECT_TOO_LARGE} from './utils/svgLimits';

export const SVG_REJECT_TOO_COMPLEX = 'svg_too_complex';
export const SVG_REJECT_BUSY = 'svg_sanitize_busy';

// Plain object so a test can lower the limits; production never writes it.
export const svgSanitizeLimits = {
    timeoutMs: 10_000,
    slots: 2,
    maxWaiting: 16,
    waitMs: 15_000
};

function busy(): RpcError {
    return RpcError.Domain('RateLimitExceeded', {
        details: {resourceType: 'svg_sanitize', reason: SVG_REJECT_BUSY}
    });
}

// The built image runs the compiled entry; a tsx dev or test process only has
// the TypeScript one beside it and needs the loader passed through.
function workerEntry(): {entry: string; execArgv?: string[]} {
    const compiled = path.join(__dirname, 'svgSanitizeWorker.js');
    if (fsSync.existsSync(compiled)) return {entry: compiled};
    return {
        entry: path.join(__dirname, 'svgSanitizeWorker.ts'),
        execArgv: ['--import', 'tsx']
    };
}

/** What SvgSanitizeHost offers its takers. */
export interface SvgSanitizeHostContract
    extends Pick<SvgSanitizeHost, 'sanitizeSvgInWorker'> {}

@Injectable()
export class SvgSanitizeHost implements SvgSanitizeHostContract {
    private readonly logger = getLogger('svgSanitize');

    // Slot count and wait queue live together so one instance owns the whole limit.
    private inUse = 0;

    private readonly waiting: Array<() => void> = [];

    private async acquireSlot(): Promise<() => void> {
        if (this.inUse < svgSanitizeLimits.slots) {
            this.inUse += 1;
        } else {
            if (this.waiting.length >= svgSanitizeLimits.maxWaiting)
                throw busy();
            // Ownership passes to the next waiter without the count dipping.
            await new Promise<void>((resolve, reject) => {
                const entry = () => {
                    clearTimeout(timer);
                    resolve();
                };
                const timer = setTimeout(() => {
                    const index = this.waiting.indexOf(entry);
                    if (index >= 0) this.waiting.splice(index, 1);
                    reject(busy());
                }, svgSanitizeLimits.waitMs);
                timer.unref();
                this.waiting.push(entry);
            });
        }
        return () => {
            const next = this.waiting.shift();
            if (next) next();
            else this.inUse -= 1;
        };
    }

    private runWorker(bytes: Buffer, maxBytes: number): Promise<Buffer> {
        return new Promise<Buffer>((resolve, reject) => {
            const {entry, execArgv} = workerEntry();
            const worker = new Worker(entry, {
                workerData: {bytes: new Uint8Array(bytes), maxBytes},
                ...(execArgv ? {execArgv} : {})
            });
            let settled = false;
            const settle = (outcome: () => void) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                void worker.terminate().catch(() => undefined);
                outcome();
            };
            const timer = setTimeout(() => {
                this.logger.warn(
                    'SVG sanitize exceeded %dms on %d bytes: terminating',
                    svgSanitizeLimits.timeoutMs,
                    bytes.length
                );
                settle(() =>
                    reject(
                        RpcError.Domain('ValidationFailed', {
                            message: 'SVG file is too complex',
                            field: 'file',
                            details: {reason: SVG_REJECT_TOO_COMPLEX}
                        })
                    )
                );
            }, svgSanitizeLimits.timeoutMs);
            timer.unref();
            worker.on('message', (message) => {
                if (message.type === 'done') {
                    settle(() => resolve(Buffer.from(message.bytes)));
                } else {
                    settle(() => reject(new Error(String(message.message))));
                }
            });
            worker.on('error', (error) => settle(() => reject(error)));
            worker.on('exit', (code) =>
                settle(() =>
                    reject(new Error(`SVG sanitize worker exited with ${code}`))
                )
            );
        });
    }

    async sanitizeSvgInWorker(
        bytes: Buffer,
        maxBytes: number = SVG_MAX_BYTES.media
    ): Promise<Buffer> {
        // Refused before a thread is started.
        if (bytes.length > maxBytes) {
            throw RpcError.Domain('ValidationFailed', {
                message: 'SVG file is too large',
                field: 'file',
                details: {
                    reason: SVG_REJECT_TOO_LARGE,
                    sizeBytes: bytes.length,
                    maxBytes
                }
            });
        }
        const release = await this.acquireSlot();
        try {
            return await this.runWorker(bytes, maxBytes);
        } finally {
            release();
        }
    }
}
