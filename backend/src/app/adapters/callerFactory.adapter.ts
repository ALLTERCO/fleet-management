import {Injectable} from '@nestjs/common';

import {IdentityAccessCallersFacade} from '../../modules/identity-access/public/facade/identityAccess.callers.facade';
import {setCallerFactory} from '../../platform/rpc/callerFactory';

import type {Caller} from '../../platform/rpc/Caller';
import type {
    CallerFactory,
    CallerFields,
    SenderFromUserOptions
} from '../../platform/rpc/callerFactory';
import type {user_t} from '../../platform/rpc/types';

/** rpc-core's caller factory over identity-access's callers; binds itself when Nest builds it. */
@Injectable()
export class CallerFactoryAdapter implements CallerFactory {
    public constructor(private readonly callers: IdentityAccessCallersFacade) {
        setCallerFactory(this);
    }

    public build(user: user_t, options?: SenderFromUserOptions): Caller {
        return this.callers.buildCaller(user, options);
    }

    public fromUser(
        user: user_t,
        options?: SenderFromUserOptions
    ): Promise<Caller> {
        return this.callers.callerFromUser(user, options);
    }

    public fromFields(fields: CallerFields): Caller {
        return this.callers.callerFromFields(fields);
    }

    public internal(): Caller {
        return this.callers.internalCaller();
    }

    public plugin(): Caller {
        return this.callers.pluginCaller();
    }
}
