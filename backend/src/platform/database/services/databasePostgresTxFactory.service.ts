import {Injectable} from '@nestjs/common';

import {DatabasePostgresTx} from './databasePostgresTx.service';

/** What DatabasePostgresTxFactory offers its takers. */
export interface DatabasePostgresTxFactoryContract
    extends Pick<DatabasePostgresTxFactory, 'build'> {}

/** Builds the transaction runner; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DatabasePostgresTxFactory
    implements DatabasePostgresTxFactoryContract
{
    static create(): DatabasePostgresTx {
        return new DatabasePostgresTxFactory().build();
    }

    build(): DatabasePostgresTx {
        return new DatabasePostgresTx();
    }
}
