import {createHash} from 'node:crypto';

import type {user_t} from '@platform/rpc/types';
import type {EditorSessionRefusal} from '../types/automationEditorSession.types';
import type {EditorSessionCheck} from '../types/automationEditorSessionNodeRed.types';

export function editorSessionKey(sessionId: string): string {
    return createHash('sha256').update(sessionId).digest('hex');
}

export function refused(refusal: EditorSessionRefusal): EditorSessionCheck {
    return {ok: false, refusal};
}

// A credential's shape is fixed by the credential; a sign-in's is re-resolved.
export function editorPrincipal(user: user_t): user_t {
    const {effectiveShape, ...rest} = user;
    const keepShape = user.credentialId !== undefined && effectiveShape;
    return {...rest, password: '', ...(keepShape ? {effectiveShape} : {})};
}

export function requireUserId(user: user_t): string {
    if (!user.userId) {
        throw new Error('Node-RED editor session needs a user id');
    }
    return user.userId;
}

export function requireOrganization(user: user_t): string {
    if (!user.organizationId) {
        throw new Error('Node-RED editor session needs an organization');
    }
    return user.organizationId;
}
