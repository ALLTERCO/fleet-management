import * as ExportHandler from '../../modules/energy/application/services/energy/exportHandler';

import type {ExportOwnership} from '../../modules/audit/audit.module';

/** Audit's export-ownership port over energy's export owner binding. */
export class AuditExportOwnershipAdapter implements ExportOwnership {
    public isExportOwner(
        filename: string,
        userId: string,
        organizationId?: string
    ): Promise<boolean> {
        return ExportHandler.isExportOwner(filename, userId, organizationId);
    }
}
