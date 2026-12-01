import {Injectable} from '@nestjs/common';

import {getJwtToken} from '../../config/jwtSecret';
import {
    signAssetPayload,
    type UploadAssetKind,
    verifyAssetPayload
} from '../utils/webUploadAssetTokens.util';
import {
    type UploadAssetTokensPort,
    UploadAssetTokensSlot
} from './ports/uploadAssetTokens.slot';

/** Signs and checks the short-lived tokens on upload asset links, with the JWT secret read per call. */
@Injectable()
export class UploadAssetTokens implements UploadAssetTokensPort {
    sign(kind: UploadAssetKind, assetPath: string, ttlSec: number): string {
        return signAssetPayload(getJwtToken(), kind, assetPath, ttlSec);
    }

    verify(kind: UploadAssetKind, assetPath: string, token: unknown): boolean {
        return verifyAssetPayload(getJwtToken(), kind, assetPath, token);
    }

    append(kind: UploadAssetKind, assetPath: string, ttlSec: number): string {
        const token = this.sign(kind, assetPath, ttlSec);
        return `${assetPath}?assetToken=${encodeURIComponent(token)}`;
    }
}

// Thin calls through the slot: plain function files keep these imports until they take the class by injection.
function tokens(): UploadAssetTokensPort {
    return UploadAssetTokensSlot.ready();
}

export function signUploadAssetPath(
    kind: UploadAssetKind,
    assetPath: string,
    ttlSec: number
): string {
    return tokens().sign(kind, assetPath, ttlSec);
}

export function verifyUploadAssetPath(
    kind: UploadAssetKind,
    assetPath: string,
    token: unknown
): boolean {
    return tokens().verify(kind, assetPath, token);
}

export function appendUploadAssetToken(
    kind: UploadAssetKind,
    assetPath: string,
    ttlSec: number
): string {
    return tokens().append(kind, assetPath, ttlSec);
}
