// The slot behind audit's Node-RED sender port; app wiring fills it before boot.
import type {Caller} from '@platform/rpc/Caller';
import type {NodeRedSender} from '../../../public/ports/audit.nodeRedSender.port';
import type {AutomationSource} from '../../../public/types/audit.types';

// One slot, filled by app wiring before boot.
const slot: {sender?: NodeRedSender} = {};

export function setNodeRedSender(sender: NodeRedSender | undefined): void {
    slot.sender = sender;
}

/** Whether the sender is the Node-RED service; false while unset (a person actor, no Node-RED claim). */
export function isNodeRedServiceSender(sender: Caller): boolean {
    return slot.sender ? slot.sender.isNodeRedServiceSender(sender) : false;
}

/** The flow behind the current call; undefined while unset (no flow claimed). */
export function currentAutomationSource(): AutomationSource | undefined {
    return slot.sender ? slot.sender.currentAutomationSource() : undefined;
}
