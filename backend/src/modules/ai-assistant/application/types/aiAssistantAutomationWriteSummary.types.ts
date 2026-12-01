export interface WriteSummary {
    title: string;
    reversible: boolean;
    affected?: string;
    /** Short extra lines a human needs to judge the write. */
    details?: string[];
    /** True when this write changes what a customer is charged. */
    billingImpact?: boolean;
    /** True when part of what will run is hidden; no stop-asking, as unread content cannot be approved */
    incomplete?: boolean;
}
