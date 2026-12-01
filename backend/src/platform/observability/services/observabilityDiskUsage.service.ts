import {readdir, stat} from 'node:fs/promises';
import * as path from 'node:path';

import {Injectable} from '@nestjs/common';

/** What ObservabilityDiskUsage offers its takers. */
export interface ObservabilityDiskUsageContract
    extends Pick<
        ObservabilityDiskUsage,
        'getDiskUsage' | 'start' | 'stop' | 'isRunning'
    > {}

const DISK_SAMPLE_INTERVAL_MS = 60_000;

const DISK_USAGE_DIRS: Record<string, string> = {
    uploads_backgrounds: path.join('uploads', 'backgrounds'),
    uploads_profile_pics: path.join('uploads', 'profilePics'),
    uploads_report_images: path.join('uploads', 'reportImages'),
    uploads_audit_logs: path.join('uploads', 'audit-logs'),
    data_dir: 'data'
};

@Injectable()
export class ObservabilityDiskUsage implements ObservabilityDiskUsageContract {
    private readonly diskUsage: Record<string, number> = {};

    private diskUsageInterval: ReturnType<typeof setInterval> | undefined;

    private diskSampleInFlight = false;

    getDiskUsage(): Record<string, number> {
        return this.diskUsage;
    }

    isRunning(): boolean {
        return this.diskUsageInterval !== undefined;
    }

    private async readDirEntries(dir: string) {
        try {
            return await readdir(dir, {withFileTypes: true});
        } catch {
            return []; // dir doesn't exist yet
        }
    }

    private async dirSizeBytes(dir: string): Promise<number> {
        let total = 0;
        for (const entry of await this.readDirEntries(dir)) {
            const full = path.join(dir, entry.name);
            if (entry.isFile()) {
                try {
                    total += (await stat(full)).size;
                } catch {
                    /* file vanished between readdir and stat */
                }
            } else if (entry.isDirectory()) {
                total += await this.dirSizeBytes(full);
            }
        }
        return total;
    }

    private async sampleDiskUsage(): Promise<void> {
        if (this.diskSampleInFlight) return; // overlap guard: skip if prior walk still running
        this.diskSampleInFlight = true;
        try {
            for (const [key, rel] of Object.entries(DISK_USAGE_DIRS)) {
                this.diskUsage[key] = await this.dirSizeBytes(
                    path.join(process.cwd(), rel)
                );
            }
        } finally {
            this.diskSampleInFlight = false;
        }
    }

    // Seed every key at 0 so getDiskUsage() is non-empty immediately, keeping the
    // fm_disk_usage_bytes HELP/TYPE in the scrape before the first async walk lands.
    private seedDiskUsage(): void {
        for (const key of Object.keys(DISK_USAGE_DIRS)) {
            if (this.diskUsage[key] === undefined) this.diskUsage[key] = 0;
        }
    }

    start(): void {
        this.seedDiskUsage();
        void this.sampleDiskUsage();
        this.diskUsageInterval = setInterval(() => {
            void this.sampleDiskUsage();
        }, DISK_SAMPLE_INTERVAL_MS);
        this.diskUsageInterval.unref();
    }

    stop(): void {
        if (this.diskUsageInterval) {
            clearInterval(this.diskUsageInterval);
            this.diskUsageInterval = undefined;
        }
    }
}
