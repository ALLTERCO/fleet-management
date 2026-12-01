import {Injectable} from '@nestjs/common';

import {AuditDrainerWorker} from './auditDrainer.worker';

/** What AuditDrainerLifecycleWorker offers its takers. */
interface AuditDrainerServiceContract
    extends Pick<
        AuditDrainerLifecycleWorker,
        'startAuditDrainer' | 'stopAuditDrainer'
    > {}

/** Starts and stops the overflow drainer. */
@Injectable()
export class AuditDrainerLifecycleWorker
    implements AuditDrainerServiceContract
{
    public constructor(private readonly drainer: AuditDrainerWorker) {}

    public startAuditDrainer(): void {
        this.drainer.start();
    }

    public stopAuditDrainer(): Promise<void> {
        return this.drainer.stop();
    }
}
