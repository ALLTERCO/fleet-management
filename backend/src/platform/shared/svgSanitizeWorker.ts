// Worker-thread entry: runs the DOM-heavy SVG clean-up where a hostile file
// can only stall this thread, which the host kills at its deadline.

import {parentPort, workerData} from 'node:worker_threads';

import {SvgSanitizer} from './svgSanitize';

const port = parentPort;
if (!port) throw new Error('svgSanitizeWorker must be started as a worker');

const input = workerData as {bytes: Uint8Array; maxBytes: number};
try {
    const clean = new SvgSanitizer().sanitize(
        Buffer.from(input.bytes),
        input.maxBytes
    );
    port.postMessage({type: 'done', bytes: new Uint8Array(clean)});
} catch (error) {
    port.postMessage({
        type: 'failed',
        message: error instanceof Error ? error.message : String(error)
    });
}
