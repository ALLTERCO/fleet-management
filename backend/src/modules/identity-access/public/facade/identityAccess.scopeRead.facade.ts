// Stateless forwarding facade: the scope read check other modules call before reading a group, place, tag or fleet scope. Every method forwards to the existing function unchanged.
import {Injectable} from '@nestjs/common';

import * as scopeRead from '../../application/services/authz/evaluator/scopeRead';

@Injectable()
export class IdentityAccessScopeReadFacade {
    /** Forwards to requireScopeRead. */
    public requireScopeRead(
        ...args: Parameters<typeof scopeRead.requireScopeRead>
    ): ReturnType<typeof scopeRead.requireScopeRead> {
        return scopeRead.requireScopeRead(...args);
    }
}
