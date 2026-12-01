// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {AuditQuery} from '../services/auditQuery.service';

declare module '../services/ports/auditQuery.slot' {
    interface AuditQuerySlot extends AuditQuery {}
}
