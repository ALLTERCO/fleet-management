// Ranges with no minute record or device gap are warned and metered, never filled

import {Injectable} from '@nestjs/common';
import {incrementCounter} from '@platform/observability/Observability';
import {getLogger} from '@platform/shared/services/logging/logger';

import {
    checkChannel,
    listChannels,
    rowsOf
} from '../utils/energyEmCompleteness.util';

import type {CounterName} from '@platform/observability/services/counters';
import type {
    CallDb,
    ChannelFinding,
    EmCompletenessSweepDeps,
    MeterChannel
} from '../types/energyEmCompleteness.types';
import type {
    CompletenessFinding,
    CompletenessKind
} from '../types/energyEmCompletenessService.types';

interface EmCompletenessResult {
    channelsChecked: number;
    findings: number;
    failures: number;
}

const FINDING_COUNTERS: Readonly<Record<CompletenessKind, CounterName>> = {
    missing_records: 'em_completeness_missing_ranges',
    counter_mismatch: 'em_completeness_counter_mismatches'
};

/** Channels whose record coverage one bootstrap call builds at most. */
const COVERAGE_BOOTSTRAP_BATCH = 100;

/** What EM completeness offers: the coverage bootstrap and the sweep. */
interface EmCompleteness {
    bootstrapEmCoverage(callDb: CallDb, batch?: number): Promise<number>;
    sweepEmCompleteness(
        deps: EmCompletenessSweepDeps
    ): Promise<EmCompletenessResult>;
}

/** EM history completeness: coverage bootstrap and the completeness sweep. */
@Injectable()
export class EmCompletenessService implements EmCompleteness {
    private readonly logger = getLogger('emCompleteness');

    // One bounded transaction per call; a writer reaching a channel first builds it itself
    public async bootstrapEmCoverage(
        callDb: CallDb,
        batch = COVERAGE_BOOTSTRAP_BATCH
    ): Promise<number> {
        let total = 0;
        for (;;) {
            const [row] = rowsOf<{fn_em_coverage_bootstrap: number}>(
                await callDb('device_em.fn_em_coverage_bootstrap', {
                    p_limit: batch
                })
            );
            const built = Number(row?.fn_em_coverage_bootstrap ?? 0);
            total += built;
            if (built < batch) return total;
        }
    }

    /** One pass over every meter channel with a sync bookmark. */
    public async sweepEmCompleteness(
        deps: EmCompletenessSweepDeps
    ): Promise<EmCompletenessResult> {
        const result: EmCompletenessResult = {
            channelsChecked: 0,
            findings: 0,
            failures: 0
        };
        for (const target of await listChannels(deps.callDb)) {
            const findings = await this.checkChannelIsolated(target, deps);
            if (findings === null) {
                result.failures++;
                continue;
            }
            result.channelsChecked++;
            for (const finding of findings) {
                result.findings++;
                this.raise({...finding, ...target}, deps);
            }
        }
        return result;
    }

    // An arrow field, so it keeps `this` when passed as the default warning.
    private readonly defaultWarn = (finding: ChannelFinding): void => {
        this.logger.warn(
            'em history incomplete kind=%s device=%d channel=%d tag=%s from=%s to=%s expectedWh=%s storedWh=%s',
            finding.kind,
            finding.device,
            finding.channel,
            finding.tag,
            finding.range_from,
            finding.range_to,
            finding.expected_wh,
            finding.stored_wh
        );
    };

    // A failing channel is counted and logged; the sweep goes on.
    private async checkChannelIsolated(
        target: MeterChannel,
        deps: EmCompletenessSweepDeps
    ): Promise<CompletenessFinding[] | null> {
        try {
            return await checkChannel(target, deps);
        } catch (err) {
            (deps.incrementCounter ?? incrementCounter)(
                'em_completeness_check_failed'
            );
            this.logger.error(
                'em completeness check failed device=%d channel=%d: %s',
                target.device,
                target.channel,
                err instanceof Error ? err.message : String(err)
            );
            return null;
        }
    }

    private raise(
        finding: ChannelFinding,
        deps: EmCompletenessSweepDeps
    ): void {
        (deps.incrementCounter ?? incrementCounter)(
            FINDING_COUNTERS[finding.kind]
        );
        (deps.warn ?? this.defaultWarn)(finding);
    }
}
