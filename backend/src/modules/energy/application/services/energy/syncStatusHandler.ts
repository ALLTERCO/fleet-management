import {
    ENERGY_SYNC_STATUS_PARAMS_SCHEMA,
    type EnergySyncDeviceStatus,
    type EnergySyncStatusParams,
    type EnergySyncStatusResponse
} from '@contracts/energy';
import {
    EM_DEVICE_HISTORY_SECONDS,
    EM_SYNC_CURRENT_LAG_SECONDS
} from '@platform/config/energy';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {type SenderCapabilities} from '../../../public/types/energy.query.types';
import {
    emChannels,
    finiteNumber,
    reportedProgressPct,
    rowKey
} from '../../utils/energySyncStatusHandler.util';
import {resolveScope} from './queryHandler';

import type {EnergyRepository} from '../../../adapters/repositories/energyRepository';
import type {EmSyncStatusRow} from '../../types/energyRepository.types';
import type {EnergySyncDeviceLookup} from '../../types/energySyncStatusHandler.types';

export function buildEnergySyncStatus(input: {
    channels: readonly {
        device: number;
        shellyID: string;
        channel: number;
    }[];
    rows: readonly EmSyncStatusRow[];
    nowS: number;
}): EnergySyncStatusResponse {
    const byChannel = new Map(
        input.rows.map((row) => [
            rowKey(Number(row.device), Number(row.channel)),
            row
        ])
    );
    let historyRemainingSeconds = 0;
    let rollupPendingBuckets = 0;
    let rollupScheduledBuckets = 0;
    let oldestRollupAgeSeconds = 0;
    const catchingUpDevices = new Set<number>();
    let channelsCatchingUp = 0;
    let totalLagSeconds = 0;

    const devices: EnergySyncDeviceStatus[] = input.channels.map((channel) => {
        const row = byChannel.get(rowKey(channel.device, channel.channel));
        const rawCursor =
            row?.sync_created === null || row?.sync_created === undefined
                ? input.nowS - EM_DEVICE_HISTORY_SECONDS
                : finiteNumber(row.sync_created);
        const cursor = Math.min(input.nowS, rawCursor);
        const lagSeconds = Math.min(
            EM_DEVICE_HISTORY_SECONDS,
            Math.max(0, input.nowS - cursor)
        );
        const pending = Math.max(0, finiteNumber(row?.rollup_pending));
        const scheduled = Math.max(0, finiteNumber(row?.rollup_scheduled));
        totalLagSeconds += lagSeconds;
        const progressPct =
            ((EM_DEVICE_HISTORY_SECONDS - lagSeconds) /
                EM_DEVICE_HISTORY_SECONDS) *
            100;
        const channelCatchingUp = lagSeconds > EM_SYNC_CURRENT_LAG_SECONDS;
        if (channelCatchingUp) {
            channelsCatchingUp++;
            catchingUpDevices.add(channel.device);
            historyRemainingSeconds += lagSeconds;
        }
        rollupPendingBuckets += pending;
        rollupScheduledBuckets += scheduled;
        if (row?.oldest_rollup_dirty) {
            const dirtyMs = new Date(row.oldest_rollup_dirty).getTime();
            if (Number.isFinite(dirtyMs)) {
                oldestRollupAgeSeconds = Math.max(
                    oldestRollupAgeSeconds,
                    Math.max(0, input.nowS - dirtyMs / 1000)
                );
            }
        }
        return {
            ...channel,
            syncedThrough:
                row?.sync_created === null || row?.sync_created === undefined
                    ? null
                    : new Date(cursor * 1000).toISOString(),
            lagSeconds: Math.round(lagSeconds),
            progressPct: reportedProgressPct(
                progressPct,
                channelCatchingUp || pending > 0
            ),
            rollupPendingBuckets: pending,
            rollupScheduledBuckets: scheduled
        };
    });
    const progressPct =
        devices.length === 0
            ? 100
            : ((devices.length * EM_DEVICE_HISTORY_SECONDS - totalLagSeconds) /
                  (devices.length * EM_DEVICE_HISTORY_SECONDS)) *
              100;

    // One rule for percentage and flag; buckets awaiting period close are provisional
    const complete = channelsCatchingUp === 0 && rollupPendingBuckets === 0;

    return {
        asOf: new Date(input.nowS * 1000).toISOString(),
        complete,
        progressPct: reportedProgressPct(progressPct, !complete),
        devicesTotal: new Set(devices.map((item) => item.device)).size,
        devicesCatchingUp: catchingUpDevices.size,
        channelsCatchingUp,
        historyRemainingSeconds: Math.round(historyRemainingSeconds),
        rollupPendingBuckets,
        rollupScheduledBuckets,
        provisional: rollupScheduledBuckets > 0,
        oldestRollupAgeSeconds: Math.round(oldestRollupAgeSeconds),
        devices
    };
}

export async function handleEnergySyncStatus(
    params: unknown,
    sender: SenderCapabilities,
    repo: EnergyRepository,
    lookup: EnergySyncDeviceLookup,
    nowS = Math.floor(Date.now() / 1000)
): Promise<EnergySyncStatusResponse> {
    const validated = validateOrThrow<EnergySyncStatusParams>(
        params,
        ENERGY_SYNC_STATUS_PARAMS_SCHEMA
    );
    if (validated.scope !== undefined && validated.devices !== undefined) {
        throw DomainError.invalidParams(
            'scope and devices are mutually exclusive'
        );
    }
    const resolved = await resolveScope(sender, validated, repo);
    return loadEnergySyncStatus({
        internalIds: resolved.internalIds,
        idMap: resolved.idMap,
        repo,
        lookup,
        nowS
    });
}

export async function loadEnergySyncStatus(input: {
    internalIds: readonly number[];
    idMap: Readonly<Record<number, string>>;
    repo: EnergyRepository;
    lookup: EnergySyncDeviceLookup;
    nowS?: number;
}): Promise<EnergySyncStatusResponse> {
    const channels = input.internalIds.flatMap((device) => {
        const shellyID = input.idMap[device];
        return emChannels(input.lookup(shellyID)).map((channel) => ({
            device,
            shellyID,
            channel
        }));
    });
    const rows = await input.repo.queryEmSyncStatus(channels);
    return buildEnergySyncStatus({
        channels,
        rows,
        nowS: input.nowS ?? Math.floor(Date.now() / 1000)
    });
}
