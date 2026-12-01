// Credential reads for other modules; each method forwards to the internal function
import {Injectable} from '@nestjs/common';

import {listExpiringCredentials} from '../../adapters/repositories/deviceIngress/deviceIngressRepository';

/** Credential reads other modules call from class code. */
@Injectable()
export class DeviceConnectionCredentialsFacade {
    /** Forwards to listExpiringCredentials: one page of credentials about to expire. */
    public listExpiringCredentials(
        ...args: Parameters<typeof listExpiringCredentials>
    ) {
        return listExpiringCredentials(...args);
    }
}
