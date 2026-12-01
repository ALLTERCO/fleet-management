// The slot behind the upload asset tokens for plain function files that cannot take them by constructor yet; the web module fills it when Nest builds them.
import type {UploadAssetKind} from '../../utils/webUploadAssetTokens.util';

/** What callers may ask of the upload asset tokens; UploadAssetTokens implements it. */
export interface UploadAssetTokensPort {
    sign(kind: UploadAssetKind, assetPath: string, ttlSec: number): string;
    verify(kind: UploadAssetKind, assetPath: string, token: unknown): boolean;
    append(kind: UploadAssetKind, assetPath: string, ttlSec: number): string;
}

const slot: {tokens?: UploadAssetTokensPort} = {};

/** Holds the one upload asset token signer; reads throw while it is unset (before Nest built it). */
export const UploadAssetTokensSlot = {
    setTokens(tokens: UploadAssetTokensPort | undefined): void {
        slot.tokens = tokens;
    },
    ready(): UploadAssetTokensPort {
        if (!slot.tokens) {
            throw new Error('upload_asset_tokens_not_ready');
        }
        return slot.tokens;
    }
};
