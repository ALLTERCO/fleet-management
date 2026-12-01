// What file download asks energy about report export owners; app wiring fills the slot

/** The report export ownership check places-dashboards forwards to. */
export abstract class PlacesDashboardsExportOwnership {
    /** True when the user (in the organization, if given) owns the export file. */
    public abstract isExportOwner(
        filename: string,
        userId: string,
        organizationId?: string
    ): Promise<boolean>;
}
