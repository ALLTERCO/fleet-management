// The slot behind audit's export-ownership port; app wiring fills it before boot.
import type {ExportOwnership} from '../../../public/ports/audit.exportOwnership.port';

// One slot, filled by app wiring before boot.
const slot: {ownership?: ExportOwnership} = {};

export function setExportOwnership(
    ownership: ExportOwnership | undefined
): void {
    slot.ownership = ownership;
}

/** Whether the user owns the export file; false while unset (the route then answers 403). */
export function isExportOwner(
    filename: string,
    userId: string,
    organizationId?: string
): Promise<boolean> {
    return slot.ownership
        ? slot.ownership.isExportOwner(filename, userId, organizationId)
        : Promise.resolve(false);
}
