// orgId tags the fanout so non-provider support listeners in other tenants are skipped

import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';

import type {
    CertificateJobResponse,
    CertificatePushRow
} from '@contracts/certificate';
import type {PushRowEvent} from '../../types/deviceConnectionPushEvents.types';

export function emitPushRow(
    jobId: string,
    row: CertificatePushRow,
    orgId: string,
    devicesEvents: DevicesEventsFacade
): void {
    const params: PushRowEvent = {jobId, row};
    devicesEvents.processAndNotifyAll(
        {method: 'Certificate.PushRow', params},
        {organizationId: orgId}
    );
}

export function emitJobUpdated(
    job: CertificateJobResponse,
    orgId: string,
    devicesEvents: DevicesEventsFacade
): void {
    devicesEvents.processAndNotifyAll(
        {method: 'Certificate.JobUpdated', params: {job}},
        {organizationId: orgId}
    );
}
