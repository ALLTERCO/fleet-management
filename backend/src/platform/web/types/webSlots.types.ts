// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {ProxyTrust} from '../services/webProxyTrust.service';
import type {SocketSender} from '../services/ws/webSafeSocketSend.service';

declare module '../services/ports/proxyTrust.slot' {
    interface ProxyTrustSlot extends ProxyTrust {}
}

declare module '../services/ports/socketSend.slot' {
    interface SocketSenderSlot extends SocketSender {}
}
