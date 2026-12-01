// What audit asks the energy module about a report artifact. Not a Nest
// token: app wiring fills audit's internal slot with it before boot.

/** What audit's download routes ask the energy module: who owns an export file. */
export abstract class ExportOwnership {
    /** True when the user (in the organization, if bound) owns the export file. */
    public abstract isExportOwner(
        filename: string,
        userId: string,
        organizationId?: string
    ): Promise<boolean>;
}
