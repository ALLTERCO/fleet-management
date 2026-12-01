// One answer to who "the Node-RED service account" is; safety rules, audit tags and activity all key on it.

import {NODE_RED_SERVICE_USERNAME} from '../../../../identity-access/application/utils/authn/serviceUsernames';

import type {Caller} from '@platform/rpc/Caller';
import type {user_t} from '@platform/rpc/types';

export {NODE_RED_SERVICE_USERNAME};

const SERVICE_GROUP = 'automation_service';

/** The resolved user behind the Node-RED service token. */
export function isNodeRedServiceUser(user: user_t | undefined): boolean {
    return (
        user?.username === NODE_RED_SERVICE_USERNAME &&
        user.group === SERVICE_GROUP
    );
}

/** The same identity, seen after it became a CommandSender. */
export function isNodeRedServiceSender(sender: Caller): boolean {
    return (
        sender.getUser()?.username === NODE_RED_SERVICE_USERNAME &&
        sender.getPrincipalType() === 'service_user'
    );
}
