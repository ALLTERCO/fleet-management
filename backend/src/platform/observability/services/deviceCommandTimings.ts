// Monitoring for individual device commands (FM → device RPCs: the probe's
// GetStatus/GetComponents/Webhook.ListAllSupported and every post-onboard call).
// Counts every command and catches the slow ones — the round-trip that drags an
// onboard — with method and ms, so a future regression is traceable by command
// rather than guessed at. Mirrors buildTimings: gated recording, bounded ring,
// rate-limited log.

import {Injectable} from '@nestjs/common';

import {tuning} from '../../config/tuning';
import {IntervalSampler} from '../../shared/services/intervalSampler';
import {getLogger} from '../../shared/services/logging/logger';
import {pushRing} from '../utils/util/ringBuffer';
import {incrementCounter, incrementLabeledCounter} from './counters';
import {getLevel} from './samplers';
import {type WindowQuery, windowedTopN} from './windowedTopN';

// 'unsupported' (device lacks the method) is an expected probe, not a failure.
export type DeviceCommandOutcome = 'ok' | 'error' | 'timeout' | 'unsupported';

export interface DeviceCommandTiming {
    // shellyID once the device is built; empty during the onboarding probe.
    label: string;
    method: string;
    ms: number;
    outcome: DeviceCommandOutcome;
}

export interface SlowDeviceCommand extends DeviceCommandTiming {
    ts: number;
}

/** What DeviceCommandTimings offers its takers. */
export interface DeviceCommandTimingsContract
    extends Pick<
        DeviceCommandTimings,
        'record' | 'querySlow' | 'listSlow' | 'resetSlow'
    > {}

@Injectable()
export class DeviceCommandTimings implements DeviceCommandTimingsContract {
    private readonly logger = getLogger('device-command');
    private readonly slowLog = new IntervalSampler(
        () => tuning.device.commandSlowLogIntervalMs
    );
    private readonly slowCommands: SlowDeviceCommand[] = [];

    // Called from the transport when a command settles (response, error, or
    // timeout). Counting is a gated Map increment — safe at thousands/sec; the slow
    // ones land in a bounded ring (level >= 2) and a rate-limited log.
    record(cmd: DeviceCommandTiming): void {
        incrementCounter('device_commands_total');
        this.recordOutcomeCounter(cmd);
        if (cmd.ms <= tuning.device.commandSlowLogMs) return;
        incrementCounter('device_commands_slow');
        this.logSlowCommand(cmd);
        if (getLevel() < 2) return;
        pushRing(
            this.slowCommands,
            {...cmd, ts: Date.now()},
            tuning.device.commandRingSize
        );
    }

    // Method-labeled so a regression names the command; unsupported kept apart.
    private recordOutcomeCounter(cmd: DeviceCommandTiming): void {
        if (cmd.outcome === 'ok') return;
        if (cmd.outcome === 'unsupported') {
            incrementLabeledCounter('device_commands_unsupported_total', {
                method: cmd.method
            });
            return;
        }
        incrementLabeledCounter('device_commands_failed_total', {
            outcome: cmd.outcome,
            method: cmd.method
        });
    }

    // At most one line per interval; the count carries how many it stands for.
    private logSlowCommand(cmd: DeviceCommandTiming): void {
        const count = this.slowLog.sample();
        if (count === null) return;
        this.logger.info(
            'slow device command method=%s ms=%d outcome=%s label=%s (x%d this window)',
            cmd.method,
            cmd.ms,
            cmd.outcome,
            cmd.label || '-',
            count
        );
    }

    // Slowest-first within the window, for the in-app Slow Operations view.
    querySlow(query: WindowQuery): SlowDeviceCommand[] {
        return windowedTopN(this.slowCommands, query, (c) => c.ms);
    }

    listSlow(): SlowDeviceCommand[] {
        return [...this.slowCommands];
    }

    resetSlow(): void {
        this.slowCommands.length = 0;
    }
}

/** What DeviceCommandTimingsFactory offers its takers. */
export interface DeviceCommandTimingsFactoryContract
    extends Pick<DeviceCommandTimingsFactory, 'build'> {}

/** Builds the timings; the holder calls it because callers run before Nest boots. */
@Injectable()
export class DeviceCommandTimingsFactory
    implements DeviceCommandTimingsFactoryContract
{
    static create(): DeviceCommandTimings {
        return new DeviceCommandTimingsFactory().build();
    }

    build(): DeviceCommandTimings {
        return new DeviceCommandTimings();
    }
}

// Created on first use so callers before boot and tests still work.
const holder: {instance?: DeviceCommandTimings} = {};

/** The device command timings, created on first use. */
export function readyDeviceCommandTimings(): DeviceCommandTimings {
    holder.instance ??= DeviceCommandTimingsFactory.create();
    return holder.instance;
}

export function recordDeviceCommand(cmd: DeviceCommandTiming): void {
    readyDeviceCommandTimings().record(cmd);
}

export function querySlowDeviceCommands(
    query: WindowQuery
): SlowDeviceCommand[] {
    return readyDeviceCommandTimings().querySlow(query);
}

export function getSlowDeviceCommands(): SlowDeviceCommand[] {
    return readyDeviceCommandTimings().listSlow();
}

export function resetSlowDeviceCommands(): void {
    readyDeviceCommandTimings().resetSlow();
}
