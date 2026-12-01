// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.
import type {ComponentEvents} from '../component/componentEvents';
import type {Commander} from '../services/Commander';
import type {OutcomeCounter} from '../services/rpcOutcomeCounter';
import type {ContractPaths} from './controlPlaneContract';

declare module '../services/ports/commander.slot' {
    interface CommanderSlot extends Commander {}
}

declare module '../services/ports/outcomeCounter.slot' {
    interface OutcomeCounterSlot extends OutcomeCounter {}
}

declare module '../services/ports/componentEvents.slot' {
    interface ComponentEventsSlot extends ComponentEvents {}
}

declare module '../services/ports/contractPaths.slot' {
    interface ContractPathsSlot extends ContractPaths {}
}
