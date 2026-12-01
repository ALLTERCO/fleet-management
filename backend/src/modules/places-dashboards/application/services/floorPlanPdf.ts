// PDF to SVG, not raster, so geometry readers keep vector paths; no pdftocairo is its own failure

import {spawn} from 'node:child_process';

import {envInt} from '@platform/config/envReader';

import {firstLine, formatMiB} from '../utils/placesDashboardsFloorPlanPdf.util';

const CONVERTER_BIN = 'pdftocairo';

// Stdin to stdout leaves no temp file; page 1 only, since a floor plan is one page
const CONVERTER_ARGS = ['-svg', '-f', '1', '-l', '1', '-', '-'];

// Just above the 20.9 MiB SVG of the reference 1.11 MiB PDF; every extra MiB costs time
const MAX_SVG_BYTES = envInt(
    'FM_FLOOR_PLAN_MAX_SVG_BYTES',
    24 * 1024 * 1024,
    64 * 1024
);

// A plan that takes longer than this is not a plan we can serve.
const CONVERT_TIMEOUT_MS = envInt(
    'FM_FLOOR_PLAN_CONVERT_TIMEOUT_MS',
    30_000,
    1000
);

/** Separate codes: missing poppler, broken file and too-big file need different actions */
type PlanConversionCode =
    | 'converter_unavailable'
    | 'conversion_failed'
    | 'converted_too_large';

export class PlanConversionError extends Error {
    readonly code: PlanConversionCode;

    constructor(code: PlanConversionCode, message: string) {
        super(message);
        this.name = 'PlanConversionError';
        this.code = code;
    }
}

export function isPlanConversionError(
    err: unknown
): err is PlanConversionError {
    return err instanceof PlanConversionError;
}

/** Exported so callers can report the limit they enforce instead of a bare too large */
export function maxConvertedSvgBytes(): number {
    return MAX_SVG_BYTES;
}

/** Rejects with PlanConversionError, never partial output; maxSvgBytes overrides the budget */
export async function convertPdfToSvg(
    bytes: Buffer,
    options: {maxSvgBytes?: number} = {}
): Promise<Buffer> {
    const maxBytes = options.maxSvgBytes ?? MAX_SVG_BYTES;
    const child = spawn(CONVERTER_BIN, CONVERTER_ARGS, {
        stdio: ['pipe', 'pipe', 'pipe']
    });

    const out: Buffer[] = [];
    let outBytes = 0;
    let overflowed = false;
    let stderr = '';

    // Stop reading once the budget is blown instead of buffering a huge output to reject it
    child.stdout.on('data', (chunk: Buffer) => {
        if (overflowed) return;
        outBytes += chunk.byteLength;
        if (outBytes > maxBytes) {
            overflowed = true;
            out.length = 0;
            child.kill('SIGKILL');
            return;
        }
        out.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(0, 2000);
    });

    const timer = setTimeout(() => child.kill('SIGKILL'), CONVERT_TIMEOUT_MS);
    // A malformed PDF makes the converter close stdin (EPIPE); the exit code gives the cause
    child.stdin.on('error', () => {});
    child.stdin.end(bytes);

    try {
        const exit = await waitForExit(child);
        if (overflowed) {
            throw new PlanConversionError(
                'converted_too_large',
                `converted plan exceeds ${formatMiB(maxBytes)} of SVG — ` +
                    'export a single floor at a smaller scale, or upload SVG directly'
            );
        }
        if (exit.spawnFailed) {
            throw new PlanConversionError(
                'converter_unavailable',
                `PDF conversion is not available on this server: ${CONVERTER_BIN} ` +
                    'is not installed (Alpine package poppler-utils)'
            );
        }
        if (exit.code !== 0) {
            throw new PlanConversionError(
                'conversion_failed',
                `could not read the PDF${stderr ? `: ${firstLine(stderr)}` : ''}`
            );
        }
        const svg = Buffer.concat(out);
        if (svg.byteLength === 0) {
            throw new PlanConversionError(
                'conversion_failed',
                'the PDF converted to an empty drawing — it may have no page 1'
            );
        }
        return svg;
    } finally {
        clearTimeout(timer);
    }
}

interface ExitResult {
    readonly code: number | null;
    readonly spawnFailed: boolean;
}

// ENOENT on spawn arrives as an 'error' event, not an exit code; an operator can fix it
function waitForExit(child: ReturnType<typeof spawn>): Promise<ExitResult> {
    return new Promise((resolve) => {
        child.once('error', (err: NodeJS.ErrnoException) => {
            resolve({code: null, spawnFailed: err.code === 'ENOENT'});
        });
        child.once('close', (code) => {
            resolve({code, spawnFailed: false});
        });
    });
}
