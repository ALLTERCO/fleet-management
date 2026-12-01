// What the fleet map asks alerts-notifications for; not a Nest token, app fills the slot

/** The alert-state rules places-dashboards forwards to. */
export abstract class PlacesDashboardsAlertStates {
    /** True when an alert in this state still wants a person to look. */
    public abstract alertNeedsAttention(state: string | undefined): boolean;
}
