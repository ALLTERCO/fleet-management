// How a handler's outcome becomes the call's result, on either call path.
import {DomainError} from '../../shared/errors/domainError';
import RpcError from '../types/RpcError';

/** Runs the handler: no value becomes null, a domain error becomes its RPC error. */
export async function settleRpcCall<T>(
    run: () => T
): Promise<Awaited<T> | null> {
    try {
        const response = await run();
        return response === undefined ? null : response;
    } catch (err: unknown) {
        // Services throw domain errors; only here do they become RPC errors.
        if (err instanceof DomainError) throw RpcError.fromDomainError(err);
        throw err;
    }
}
