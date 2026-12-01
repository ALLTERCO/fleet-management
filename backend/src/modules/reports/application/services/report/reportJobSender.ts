import {callerFromFields} from '../../../../../platform/rpc/callerFactory';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {ReportJobSenderSnapshot} from '../../../../energy/public/types/energy.reportExport.types';

export function snapshotReportSender(sender: Caller): ReportJobSenderSnapshot {
    return {
        permissions: [...sender.getPermissions()],
        roles: [...sender.getRoles()],
        username: sender.getUser()?.username,
        organizationId: sender.getOrganizationId(),
        tenantPinned: sender.isTenantPinned(),
        userId: sender.getUserId(),
        isPlatformAdmin: sender.isPlatformAdmin(),
        trusted: sender.isTrusted(),
        mfaPresent: sender.isMfaPresent(),
        sourceIp: sender.getSourceIp(),
        credentialBoundary: sender.getCredentialBoundary()
    };
}

// Sync permission checks read the shape, so the worker's sender loads it as
// a request sender does; a snapshot never carries one.
export async function restoreReportSender(
    snapshot: ReportJobSenderSnapshot
): Promise<Caller> {
    const sender = callerFromFields(snapshot);
    await sender.loadV2EffectiveShape();
    return sender;
}
