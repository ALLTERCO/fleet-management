/** What devices asks to switch journal debug on or off for one device. */
export interface DevicesJournalDebugInput {
    organizationId: string;
    deviceId: string;
    /** 0 switches it off. */
    minutes: number;
    userId?: string;
}

/** What devices asks to switch EM live debug capture on or off for one device. */
export interface DevicesEmLiveDebugSetInput {
    organizationId: string;
    shellyId: string;
    /** 0 stops the capture and deletes what it captured. */
    hours: number;
    userId?: string;
}

/** One page of EM live debug frames to read. */
export interface DevicesEmLiveDebugReadInput {
    organizationId: string;
    shellyId: string;
    after: number;
    limit: number;
}

/** When a debug switch ends; null when it is off. */
export interface DevicesDebugUntil {
    until: string | null;
}

/** One captured EM live debug value. */
export interface DevicesEmLiveDebugFrame {
    id: number;
    ts: string;
    component: string;
    field: string;
    value: number;
}

/** One page of captured frames. */
export interface DevicesEmLiveDebugPage {
    until: string | null;
    frames: DevicesEmLiveDebugFrame[];
    hasMore: boolean;
}
