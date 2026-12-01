import {processAndNotifyAll} from '../ports/events.slot';

import type {OperationJobSnapshot} from '@contracts/job';
import type {JobUnitUpdatedEvent} from '../../types/organizationEvents.types';

export function emitJobUpdated(job: OperationJobSnapshot, orgId: string): void {
    processAndNotifyAll(
        {method: 'Job.Updated', params: {job}},
        {organizationId: orgId}
    );
}

export function emitJobUnitUpdated(
    event: JobUnitUpdatedEvent,
    orgId: string
): void {
    processAndNotifyAll(
        {method: 'Job.UnitUpdated', params: event},
        {organizationId: orgId}
    );
}
