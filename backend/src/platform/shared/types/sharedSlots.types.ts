// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {FaultGuard} from '../services/faultGuard';
import type {FireAndForget} from '../services/fireAndForget';

declare module '../services/ports/faultGuard.slot' {
    interface FaultGuardSlot extends FaultGuard {}
}

declare module '../services/ports/fireAndForget.slot' {
    interface FireAndForgetSlot extends FireAndForget {}
}
