import {
    type DomainErrorKind,
    type FieldError,
    makeDomainError,
    type RpcErrorPayload
} from '../../../types/api/errors';
import {errorMessageOf} from '../utils/errors/errorFields';

export type DomainErrorOverride = Parameters<typeof makeDomainError>[1];

// JSON-RPC's own invalid-params code; not a registry kind, kept so wire codes stay the same.
const INVALID_PARAMS_CODE = -32602;

/** An expected failure with a stable code; the controller base turns it into an RPC error. */
export class DomainError extends Error {
    public readonly code: number;
    public readonly data: RpcErrorPayload['data'];

    public constructor(
        public readonly kind: DomainErrorKind | 'InvalidParams',
        public readonly override?: DomainErrorOverride
    ) {
        const payload: RpcErrorPayload =
            kind === 'InvalidParams'
                ? {
                      code: INVALID_PARAMS_CODE,
                      message: override?.message ?? 'Invalid Params',
                      ...(override?.fieldErrors?.length
                          ? {data: {fieldErrors: override.fieldErrors}}
                          : {})
                  }
                : makeDomainError(kind, override);
        super(payload.message);
        this.name = 'DomainError';
        this.code = payload.code;
        this.data = payload.data;
    }

    public static invalidParams(
        message?: string,
        fieldErrors?: FieldError[]
    ): DomainError {
        return new DomainError('InvalidParams', {message, fieldErrors});
    }

    /** `ResourceNotFound` naming the resource type and its id. */
    public static notFound(
        resourceType: string,
        identifier?: string | number
    ): DomainError {
        const details: Record<string, unknown> = {resourceType};
        if (identifier !== undefined) details.identifier = identifier;
        return new DomainError('ResourceNotFound', {
            message: `${resourceType} not found`,
            details
        });
    }

    /** `OperationFailed` carrying the operation and the caught cause's message. */
    public static operationFailed(
        operation: string,
        cause?: unknown
    ): DomainError {
        const message = errorMessageOf(cause);
        return new DomainError('OperationFailed', {
            message: message
                ? `${operation} failed: ${message}`
                : `${operation} failed`,
            operation,
            ...(message !== undefined ? {details: {cause: message}} : {})
        });
    }
}
