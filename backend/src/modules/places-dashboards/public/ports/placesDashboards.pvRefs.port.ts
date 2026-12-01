// What dashboard settings ask reports about PV meter refs; app wiring fills the slot
import type {PvMeterRef} from '@contracts/dashboard';

/** The PV meter-ref overlap rules places-dashboards forwards to. */
export abstract class PlacesDashboardsPvRefs {
    /** First generation ref that overlaps a grid ref, else null. */
    public abstract pvRefsOverlap(
        gridRefs: readonly PvMeterRef[],
        generationRefs: readonly PvMeterRef[]
    ): PvMeterRef | null;

    /** First ref that overlaps an earlier ref in the same array, else null. */
    public abstract pvRefsSelfOverlap(
        refs: readonly PvMeterRef[]
    ): PvMeterRef | null;
}
