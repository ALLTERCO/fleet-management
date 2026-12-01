// devices' entity-type capabilities and actions for other modules (TARGET 6.1): every method forwards
// to the internal Capabilities and ActionAdapter; nothing is kept here.

import {Injectable} from '@nestjs/common';

import {ActionAdapter} from '../../application/services/entity/actionAdapter';
import {Capabilities} from '../../application/services/entity/capabilities';

/** The registered entity types, their Shelly components and actions. */
@Injectable()
export class DevicesEntityCapabilitiesFacade {
    public constructor(
        private readonly capabilities: Capabilities,
        private readonly actionAdapter: ActionAdapter
    ) {}

    /** Forwards to Capabilities.listRegisteredEntityTypes. */
    public listRegisteredEntityTypes(
        ...args: Parameters<Capabilities['listRegisteredEntityTypes']>
    ) {
        return this.capabilities.listRegisteredEntityTypes(...args);
    }

    /** The Shelly component an entity type maps to, when it has one. */
    public shellyComponentByEntityType(entityType: string) {
        return this.capabilities.ENTITY_TYPE_TO_SHELLY_COMPONENT[entityType];
    }

    /** Forwards to ActionAdapter.actionsForEntityType. */
    public actionsForEntityType(
        ...args: Parameters<ActionAdapter['actionsForEntityType']>
    ) {
        return this.actionAdapter.actionsForEntityType(...args);
    }

    /** Forwards to ActionAdapter.shellyMethodForAction. */
    public shellyMethodForAction(
        ...args: Parameters<ActionAdapter['shellyMethodForAction']>
    ) {
        return this.actionAdapter.shellyMethodForAction(...args);
    }
}
