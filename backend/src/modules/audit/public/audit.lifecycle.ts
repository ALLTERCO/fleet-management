// Audit's lifecycle: overflow stream, drainer and historical secret scrub.
import {Injectable, type OnModuleInit} from '@nestjs/common';
import {registerOverflowStreamSource} from '@platform/shared/services/healthSources';

import {scrubHistoricalAuditSecrets as auditHistoricalSecretsScrubHistoricalAuditSecrets} from '../application/services/auditHistoricalSecrets.service';
import {AuditOverflowService} from '../application/services/auditOverflow.service';
import {AuditDrainerLifecycleWorker} from '../application/workers/auditDrainerLifecycle.worker';

import type {RedisStream} from '@platform/redis/RedisStream';
import type {AuditLogEntry} from '../application/services/AuditLogger';

/** What app calls on audit's overflow stream and drainer. */
@Injectable()
export class Audit implements OnModuleInit {
    public constructor(
        private readonly overflow: AuditOverflowService,
        private readonly drainer: AuditDrainerLifecycleWorker
    ) {}

    /** Fills platform's streams health report with audit's overflow stream. */
    public onModuleInit(): void {
        registerOverflowStreamSource('audit', () => this.getOverflowStream());
    }

    /** Spills one audit row to the Redis overflow stream; resolves whether it was kept. */
    public spillAuditEntry(entry: AuditLogEntry): Promise<boolean> {
        return this.overflow.spillAuditEntry(entry);
    }

    /** Waits for overflow writes still in flight. */
    public awaitInflightSpills(): Promise<void> {
        return this.overflow.awaitInflightSpills();
    }

    /** The Redis stream that holds overflowed audit rows. */
    public getOverflowStream(): RedisStream {
        return this.overflow.getOverflowStream();
    }

    /** Starts the overflow drainer. */
    public startAuditDrainer(): void {
        return void this.drainer.startAuditDrainer();
    }

    /** Stops the overflow drainer. */
    public stopAuditDrainer(): Promise<void> {
        return this.drainer.stopAuditDrainer();
    }
}

/** Removes secrets that older versions stored in audit rows. */
export function scrubHistoricalAuditSecrets(): Promise<void> {
    return auditHistoricalSecretsScrubHistoricalAuditSecrets();
}
