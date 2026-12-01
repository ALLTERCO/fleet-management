// Shared caller builder for web entry points. buildSender is sync;
// senderFromUser also loads what sync checks read (shape, org devices) for
// one-shot handlers. Both forward to rpc-core's caller factory port.

import {buildCaller, callerFromUser} from '../../rpc/callerFactory';

import type {Caller} from '../../rpc/Caller';
import type {SenderFromUserOptions} from '../../rpc/callerFactory';
import type {user_t} from '../../rpc/types';

export function buildSender(
    user: user_t,
    options: SenderFromUserOptions = {}
): Caller {
    return buildCaller(user, options);
}

export async function senderFromUser(
    user: user_t,
    options: SenderFromUserOptions = {}
): Promise<Caller> {
    return await callerFromUser(user, options);
}
