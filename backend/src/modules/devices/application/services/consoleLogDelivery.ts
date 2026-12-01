// Connects the log appender to delivery. The fan-out calls it when Nest starts it; the
// appender imports no app module, so config can load it first without a cycle.

import * as Observability from '../../../../platform/observability/Observability';
import {connectConsoleLogSink} from '../../../../platform/shared/websocketAppender';
import {readyConsoleLogFanout} from './ports/consoleLogFanout.slot';
import {emitConsoleLogBatch} from './ShellyEvents';

export function connectConsoleLogDelivery(): void {
    connectConsoleLogSink({
        emitLocal: emitConsoleLogBatch,
        // Through the slot, so the fan-out that connects this imports no cycle back.
        publishToPeers: (batch) =>
            readyConsoleLogFanout().publishConsoleLogBatch(batch),
        countDrops: (kind, count) =>
            Observability.incrementLabeledCounter(
                'ws_log_lines_dropped_total',
                {kind},
                count
            )
    });
}
