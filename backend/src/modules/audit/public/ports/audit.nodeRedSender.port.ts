// What audit asks the automation module about an action's sender. App provides
// the adapter under this class and fills audit's internal slot with it while
// Nest builds the context.
import type {Caller} from '@platform/rpc/Caller';
import type {AutomationSource} from '../types/audit.types';

/** What audit's action provenance asks the automation module: the Node-RED sender and its flow. */
export abstract class NodeRedSender {
    /** True when the sender is the Node-RED service account. */
    public abstract isNodeRedServiceSender(sender: Caller): boolean;
    /** The flow that made the current call, read in the caller's async context; undefined outside one. */
    public abstract currentAutomationSource(): AutomationSource | undefined;
}
