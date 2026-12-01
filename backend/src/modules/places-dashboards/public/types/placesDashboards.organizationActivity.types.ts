// Own activity shapes for the organization-activity port, matching accepted kinds

/** The kind of work an organization activity guards while it runs. */
type PlacesDashboardsActivityKind =
    | 'file'
    | 'dispatch'
    | 'provider'
    | 'stream'
    | 'export';

/** Which organization an activity runs for and what kind of work it guards. */
export interface PlacesDashboardsActivityInput {
    organizationId: string;
    kind: PlacesDashboardsActivityKind;
}
