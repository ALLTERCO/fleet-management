// Per-component event-descriptor lookup. Walks the FM component class
// (doc-grounded SoT) first, falls back to the per-device live catalog
// fetched from `Webhook.ListAllSupported`. Same shape as Matter cluster
// XML + openHAB thing-type XML: schema lives in code, device data is a
// validation/discovery signal.

import {Injectable} from '@nestjs/common';

import {readyComponentEvents} from '../services/ports/componentEvents.slot';

import type {
    ComponentEventAttr,
    ComponentEventDescriptor
} from './componentEventTypes';

// The per-device event catalog, reduced to what findInDeviceCatalog reads.
export interface ComponentEventCatalog {
    byEventName: ReadonlyMap<
        string,
        ReadonlyArray<{
            component: string;
            event: string;
            attrs: ReadonlyArray<unknown>;
        }>
    >;
}

// Commander registers its lookup here: it imports every component, so importing it back would be a cycle.
interface ComponentLookupTarget {
    events: ReadonlyArray<ComponentEventDescriptor>;
}
type GetComponentFn = (name: string) => ComponentLookupTarget | undefined;

export interface ResolvedEvent {
    descriptor: ComponentEventDescriptor;
    /** Where the descriptor came from. */
    source: 'component-class' | 'device-catalog';
}

export function componentTypeOf(componentKey: string): string {
    const colon = componentKey.indexOf(':');
    return colon === -1 ? componentKey : componentKey.slice(0, colon);
}

// Device-catalog lookup. Returns the entry the device declared via
// `Webhook.ListAllSupported`, normalized to ComponentEventDescriptor.
function findInDeviceCatalog(
    catalog: ComponentEventCatalog | undefined,
    componentKey: string,
    eventName: string
): ComponentEventDescriptor | undefined {
    if (!catalog) return undefined;
    const type = componentTypeOf(componentKey);
    if (!type) return undefined;
    const entry = catalog.byEventName
        .get(eventName)
        ?.find((d) => d.component === type);
    if (!entry) return undefined;
    return {
        event: entry.event,
        attrs: entry.attrs as ReadonlyArray<ComponentEventAttr>
    };
}

/** What callers may ask of the event lookup; ComponentEvents implements it. */
export interface ComponentEventsPort {
    setComponentLookup(fn: GetComponentFn): void;
    findComponentEvent(input: {
        componentKey: unknown;
        eventName: string;
        deviceCatalog: ComponentEventCatalog | undefined;
    }): ResolvedEvent | undefined;
}

@Injectable()
export class ComponentEvents implements ComponentEventsPort {
    private getComponentFn: GetComponentFn | undefined;

    setComponentLookup(fn: GetComponentFn): void {
        this.getComponentFn = fn;
    }

    // Component-class lookup. Returns the doc-grounded descriptor declared
    // by the FM component class for this component type, or undefined.
    private findInComponentClass(
        componentKey: string,
        eventName: string
    ): ComponentEventDescriptor | undefined {
        const type = componentTypeOf(componentKey);
        if (!type) return undefined;
        const getComponent = this.getComponentFn;
        if (!getComponent) return undefined;
        const instance = getComponent(type);
        if (!instance) return undefined;
        return instance.events.find((e) => e.event === eventName);
    }

    findComponentEvent(input: {
        componentKey: unknown;
        eventName: string;
        deviceCatalog: ComponentEventCatalog | undefined;
    }): ResolvedEvent | undefined {
        const key =
            typeof input.componentKey === 'string' ? input.componentKey : '';
        if (!key) return undefined;
        const fromClass = this.findInComponentClass(key, input.eventName);
        if (fromClass) {
            return {descriptor: fromClass, source: 'component-class'};
        }
        const fromCatalog = findInDeviceCatalog(
            input.deviceCatalog,
            key,
            input.eventName
        );
        if (fromCatalog) {
            return {descriptor: fromCatalog, source: 'device-catalog'};
        }
        return undefined;
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
export function setComponentLookup(fn: GetComponentFn): void {
    readyComponentEvents().setComponentLookup(fn);
}

export function findComponentEvent(input: {
    componentKey: unknown;
    eventName: string;
    deviceCatalog: ComponentEventCatalog | undefined;
}): ResolvedEvent | undefined {
    return readyComponentEvents().findComponentEvent(input);
}
