import type {WriteAction} from './aiAssistantWriteConfirmation.types';

export interface TokenPayload extends WriteAction {
    iat: number;
    exp: number;
}
