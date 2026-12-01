// Audit-write for report generation. One shape across every report kind.

import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {identityAccess} from '../../../../identity-access/public/facade/identityAccess.facade';

import type {Caller} from '../../../../../platform/rpc/Caller';

export async function writeReportGeneratedAudit(
    sender: Caller,
    input: {
        reportType: string;
        rows: number;
        meta: {file: string; size?: number | unknown};
        generateStart: number;
    }
): Promise<void> {
    await identityAccess.writeReportGenerated({
        tenantId: identityAccess.canCrossOrganizationBoundary(sender)
            ? null
            : requireOrganizationId(sender),
        actorId: identityAccess.authzAuditActor(sender.getUser?.()),
        reportType: input.reportType,
        rows: input.rows,
        sizeBytes:
            typeof input.meta.size === 'number' ? input.meta.size : undefined,
        durationMs: Date.now() - input.generateStart,
        file: input.meta.file
    });
}
