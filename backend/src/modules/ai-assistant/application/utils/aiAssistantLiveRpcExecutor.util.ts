import type {Sendable} from '@platform/rpc/types';
import type {
    Captured,
    RpcErrorEnvelope
} from '../types/aiAssistantLiveRpcExecutor.types';

export function collectingSendable(captured: Captured): Sendable {
    return {
        send(data: string) {
            const parsed = JSON.parse(data);
            if (parsed?.error) {
                captured.error = parsed.error;
                return;
            }
            captured.result = parsed?.result ?? parsed;
        }
    };
}

// Validation errors name fields under details, form errors under fieldErrors; read both
export function fieldErrorsOf(error: RpcErrorEnvelope): unknown[] | undefined {
    const list = error.data?.fieldErrors ?? error.data?.details;
    return Array.isArray(list) && list.length > 0 ? list : undefined;
}
