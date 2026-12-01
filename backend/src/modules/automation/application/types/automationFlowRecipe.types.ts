export interface AutomationRecipe {
    name: string;
    when: AutomationTrigger;
    who: AutomationTarget;
    what: AutomationAction;
}

export type AutomationTrigger =
    | {kind: 'cron'; cron: string}
    | {kind: 'everySeconds'; seconds: number}
    | {kind: 'onEvents'; events: string[]};

export interface AutomationTarget {
    deviceIds?: string[];
    groupIds?: number[];
    locationIds?: number[];
    tagKeys?: string[];
    /** The whole fleet. Deliberately explicit, never the default. */
    fleet?: boolean;
}

export interface AutomationAction {
    method: string;
    params?: Record<string, unknown>;
}
