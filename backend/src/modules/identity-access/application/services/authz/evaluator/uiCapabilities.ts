import {
    COMPONENT_DEFINITIONS,
    COMPONENT_ORDER,
    type ComponentCapabilityMap,
    type ComponentName,
    type CrudOperation,
    type UiCapabilities
} from '../../../../../../types/api/permissions';
import {canPerformComponentOperation} from './componentPermission';
import {canManageOrganizationSettings} from './policies';

import type {Caller} from '../../../../../../platform/rpc/Caller';

export function resolveUiCapabilities(
    sender: Caller | undefined
): UiCapabilities {
    return {
        components: resolveComponentCapabilities(sender),
        manageOrganizationSettings:
            sender !== undefined && canManageOrganizationSettings(sender)
    };
}

function resolveComponentCapabilities(
    sender: Caller | undefined
): ComponentCapabilityMap {
    const capabilities = {} as ComponentCapabilityMap;
    for (const component of COMPONENT_ORDER) {
        capabilities[component] = resolveOperations(sender, component);
    }
    return capabilities;
}

function resolveOperations(
    sender: Caller | undefined,
    component: ComponentName
): Partial<Record<CrudOperation, boolean>> {
    const operations: Partial<Record<CrudOperation, boolean>> = {};
    for (const operation of COMPONENT_DEFINITIONS[component]
        .availableOperations) {
        operations[operation] = canPerformOperation(
            sender,
            component,
            operation
        );
    }
    return operations;
}

function canPerformOperation(
    sender: Caller | undefined,
    component: ComponentName,
    operation: CrudOperation
): boolean {
    return canPerformComponentOperation(sender, component, operation).allowed;
}
