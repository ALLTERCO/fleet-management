// The one global pipe for Nest-routed RPC methods: validates the params
// argument against the method's DTO with today's validator.
import {
    type ArgumentMetadata,
    Injectable,
    type PipeTransform
} from '@nestjs/common';

import {RpcParamsSchema} from '../utils/rpcArguments';

/** Throws today's InvalidParams; arguments without a DTO pass unchanged. */
@Injectable()
export class RpcValidationPipe implements PipeTransform<unknown, unknown> {
    public transform(value: unknown, metadata: ArgumentMetadata): unknown {
        return metadata.schema instanceof RpcParamsSchema
            ? metadata.schema.parse(value)
            : value;
    }
}
