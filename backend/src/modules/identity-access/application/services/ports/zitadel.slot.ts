// The slot behind the Zitadel service for plain function files that cannot take it by constructor yet; the identity-access module fills it when Nest builds the service.
import type {ZitadelService} from '../zitadel/ZitadelService';

// One slot, filled as the service is built.
const slot: {service?: ZitadelService} = {};

export function setZitadelService(service: ZitadelService | undefined): void {
    slot.service = service;
}

/** The Zitadel service; throws while unset (before Nest built it). */
export function readyZitadelService(): ZitadelService {
    if (!slot.service) {
        throw new Error('zitadel_service_not_ready');
    }
    return slot.service;
}
