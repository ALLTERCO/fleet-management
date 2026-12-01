import {Injectable} from '@nestjs/common';

import {ConnectionContext} from './webConnectionContext.service';

import type {ConnectionContextOptions} from '../../types/webConnectionContext.types';

/** What ConnectionContextFactory offers its takers. */
export interface ConnectionContextFactoryContract
    extends Pick<ConnectionContextFactory, 'create'> {}

/** Builds the context of one accepted client socket. */
@Injectable()
export class ConnectionContextFactory
    implements ConnectionContextFactoryContract
{
    create(opts: ConnectionContextOptions): ConnectionContext {
        return new ConnectionContext(opts);
    }
}
