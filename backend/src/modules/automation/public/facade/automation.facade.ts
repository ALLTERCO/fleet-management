// Other modules' entry to automation: every method forwards to the internal function; nothing is kept here.
import {Injectable} from '@nestjs/common';

import {nodeRedAvailable} from '../../application/services/nodeRed/available';
import {assertNodeRedServiceMayCall} from '../../application/services/nodeRed/nodeRedServiceDenylist';

import type {Caller} from '@platform/rpc/Caller';
import type {NodeRedServiceCall} from '../types/automation.types';

/** What other modules take from automation. */
@Injectable()
export class AutomationFacade {
    /** Refuses a denied call when the caller is the Node-RED service account. */
    public assertNodeRedServiceMayCall(
        sender: Caller,
        call: NodeRedServiceCall
    ): void {
        assertNodeRedServiceMayCall(sender, call);
    }

    /** Whether this install has Node-RED enabled. */
    public nodeRedAvailable(): boolean {
        return nodeRedAvailable();
    }
}

export const automation = new AutomationFacade();
