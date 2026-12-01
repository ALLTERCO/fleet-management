// Same adapter as the Automation RPCs, so the editor and RPCs agree on a Fleet Manager persona.

import {senderFromUser} from '@platform/web/utils/webSenderFromRequest.util';

import {canManageAutomations} from '../../../../identity-access/application/services/component/authzPermissions';

import type {user_t} from '@platform/rpc/types';

export async function mayUseNodeRedEditor(
    user: user_t | undefined
): Promise<boolean> {
    if (!user || user.username === '<UNAUTHORIZED>') return false;
    const sender = await senderFromUser(user);
    return canManageAutomations(sender);
}
