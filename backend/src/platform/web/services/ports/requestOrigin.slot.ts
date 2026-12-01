// The slot behind the request origin checks for plain function files that cannot take them by constructor yet; the web module fills it when Nest builds them.
import type {OriginRequest} from '../../utils/webRequestOrigin.util';

/** What callers may ask of the request origin checks; RequestOrigin implements it. */
export interface RequestOriginPort {
    requestOrigin(req: OriginRequest): string | undefined;
    allowedSessionOrigin(req: OriginRequest): string | undefined;
    isTrustedBrowserRequest(req: OriginRequest): boolean;
}

const slot: {origin?: RequestOriginPort} = {};

/** Holds the one request origin check; reads throw while it is unset (before Nest built it). */
export const RequestOriginSlot = {
    setOrigin(origin: RequestOriginPort | undefined): void {
        slot.origin = origin;
    },
    ready(): RequestOriginPort {
        if (!slot.origin) {
            throw new Error('request_origin_not_ready');
        }
        return slot.origin;
    }
};
