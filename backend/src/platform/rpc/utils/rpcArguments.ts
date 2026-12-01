// The positional arguments an RPC method takes, as Nest parameter metadata, so
// the Nest pipeline fills them and validates the params against the method's DTO.
import {type ArgumentMetadata, assignMetadata} from '@nestjs/common';

import {validateOrThrow} from './validateOrThrow';
import {type ParamsSchema, ValidationError, validateParams} from './validation';

type StandardSchema = NonNullable<ArgumentMetadata['schema']>;
type StandardResult = Awaited<
    ReturnType<StandardSchema['~standard']['validate']>
>;

/** Metadata key of a method's arguments, read by ExternalContextCreator. */
export const RPC_ARGS_METADATA = 'fleet:rpc:args';

/** Which part of a call fills an argument, in the order handlers take them. */
export const RpcArg = {
    Params: 0,
    Sender: 1,
    Connection: 2,
    Request: 3
} as const;

/** A method's params DTO (JSON Schema or DTO class) as a Standard Schema the pipe parses. */
export class RpcParamsSchema implements StandardSchema {
    public readonly '~standard': StandardSchema['~standard'];

    public constructor(private readonly json: ParamsSchema) {
        this['~standard'] = {
            version: 1,
            vendor: 'fleet-manager',
            validate: (value) => this.check(value)
        };
    }

    /** The validated params, or today's InvalidParams with each field's code. */
    public parse(value: unknown): unknown {
        return validateOrThrow(value, this.json);
    }

    private check(value: unknown): StandardResult {
        try {
            return {value: validateParams(value, this.json)};
        } catch (error) {
            if (!(error instanceof ValidationError)) throw error;
            return {
                issues: error.failures.map(({field, error: message}) => ({
                    message,
                    path: field ? field.split('.') : undefined
                }))
            };
        }
    }
}

/** Declares the handler's arguments; Expose calls it for every RPC method. */
export function declareRpcArguments(
    target: object,
    key: string | symbol,
    params: ParamsSchema | undefined
): void {
    const schema = params ? new RpcParamsSchema(params) : undefined;
    let args = assignMetadata({}, RpcArg.Params, 0, {data: undefined, schema});
    args = assignMetadata(args, RpcArg.Sender, 1);
    args = assignMetadata(args, RpcArg.Connection, 2);
    args = assignMetadata(args, RpcArg.Request, 3);
    Reflect.defineMetadata(RPC_ARGS_METADATA, args, target.constructor, key);
}
