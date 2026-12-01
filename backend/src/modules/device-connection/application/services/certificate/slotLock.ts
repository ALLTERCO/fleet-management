// Single-FM scope; a present map key, even with an empty queue, means a holder owns it

import {Injectable} from '@nestjs/common';

import {key} from '../../utils/deviceConnectionSlotLock.util';

type Resolver = () => void;

interface QueueEntry {
    resolve: Resolver;
    // Set by whichever fires first (timeout or release) to guard against double-resolve
    settled: boolean;
}

/** The per-(device, slot) lock the certificate and credential push workers share; acquire resolves to the release function. */
interface DeviceSlotLocking {
    acquire(
        deviceId: string,
        slot: string,
        timeoutMs: number
    ): Promise<() => void>;
}

@Injectable()
export class SlotLock implements DeviceSlotLocking {
    private readonly queues = new Map<string, QueueEntry[]>();

    public async acquire(
        deviceId: string,
        slot: string,
        timeoutMs: number
    ): Promise<() => void> {
        const k = key(deviceId, slot);
        const existing = this.queues.get(k);
        if (!existing) {
            this.queues.set(k, []);
            return () => this.releaseFirst(k);
        }
        return new Promise<() => void>((resolve, reject) => {
            const entry: QueueEntry = {
                resolve: () => {
                    if (entry.settled) return;
                    entry.settled = true;
                    clearTimeout(timer);
                    resolve(() => this.releaseFirst(k));
                },
                settled: false
            };
            const timer = setTimeout(() => {
                if (entry.settled) return;
                entry.settled = true;
                const q = this.queues.get(k);
                if (q) {
                    const idx = q.indexOf(entry);
                    if (idx >= 0) q.splice(idx, 1);
                }
                reject(
                    new Error(
                        `slot lock acquire timed out after ${timeoutMs}ms for ${k}`
                    )
                );
            }, timeoutMs);
            existing.push(entry);
        });
    }

    public __resetForTests(): void {
        this.queues.clear();
    }

    private releaseFirst(k: string): void {
        const q = this.queues.get(k);
        if (!q) return;
        // Skip entries the timeout already settled; its splice may not have run yet in a race
        while (q.length > 0) {
            const next = q.shift();
            if (next && !next.settled) {
                next.resolve();
                return;
            }
        }
        this.queues.delete(k);
    }
}
