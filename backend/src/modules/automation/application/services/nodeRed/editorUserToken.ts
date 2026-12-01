// Lets Node-RED's own audit log name the FM user; deploy/nodered/settings.js verifies it in adminAuth.tokens.

import {tuning} from '@platform/config/tuning';

import {
    NODE_RED_USER_HEADER,
    signNodeRedUserToken
} from '../../utils/automationEditorUserToken.util';

import type {NodeRedEditorIdentity} from '../../types/automationEditorUserToken.types';

/** The signed user header, or none when no proxy secret is configured. */
export function nodeRedUserHeader(
    identity: NodeRedEditorIdentity,
    nowMs = Date.now()
): Record<string, string> {
    const secret = tuning.nodeRed.proxySecret;
    if (!secret) return {};
    return {
        [NODE_RED_USER_HEADER]: signNodeRedUserToken(identity, {secret, nowMs})
    };
}
