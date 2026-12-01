/** Where a component's pushes to browser tabs go; devices fills it when it loads. */
export interface ComponentHooks {
    /** Sends a component event to every tab that may see it. */
    notifyEvent(component: string, event: string): void;
    /** Sends a component status patch about one device to its readers. */
    notifyStatus(patch: object, shellyID: string): void;
}

const slot: {hooks?: ComponentHooks} = {};

export function setComponentHooks(hooks: ComponentHooks | undefined): void {
    slot.hooks = hooks;
}

export function notifyComponentEvent(component: string, event: string): void {
    slot.hooks?.notifyEvent(component, event);
}

export function notifyComponentStatus(patch: object, shellyID: string): void {
    slot.hooks?.notifyStatus(patch, shellyID);
}
