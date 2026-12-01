// Action V2 webhook config; signing keys are runtime-mutable (see runtimeKeys.ts).

import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import {RuntimeKeys} from './runtimeKeys';

/** The current and previous signing key of each Zitadel action target. */
export interface ZitadelSigningKeys {
    zitadelGrantSigningKey(): Promise<string>;
    zitadelGrantSigningKeyPrevious(): Promise<string>;
    zitadelGdprSigningKey(): Promise<string>;
    zitadelGdprSigningKeyPrevious(): Promise<string>;
}

/** Reads each target's signing keys from the runtime keystore. */
@Injectable()
export class ZitadelActionsConfig implements ZitadelSigningKeys {
    public constructor(private readonly runtimeKeys: RuntimeKeys) {}

    public async zitadelGrantSigningKey(): Promise<string> {
        return (await this.runtimeKeys.getGrantKeys()).current;
    }

    public async zitadelGrantSigningKeyPrevious(): Promise<string> {
        return (await this.runtimeKeys.getGrantKeys()).previous;
    }

    public async zitadelGdprSigningKey(): Promise<string> {
        return (await this.runtimeKeys.getGdprKeys()).current;
    }

    public async zitadelGdprSigningKeyPrevious(): Promise<string> {
        return (await this.runtimeKeys.getGdprKeys()).previous;
    }
}

// Replay window applied to both targets.
export function zitadelActionReplaySkewMs(): number {
    return envInt('FM_ZITADEL_ACTION_REPLAY_SKEW_MS', 5 * 60 * 1000);
}

// Non-empty keys ordered current → previous for rotation overlap.
export function activeKeys(current: string, previous: string): string[] {
    const out: string[] = [];
    if (current.length > 0) out.push(current);
    if (previous.length > 0 && previous !== current) out.push(previous);
    return out;
}
