import {Injectable} from '@nestjs/common';

import {DatabaseTransactionScope} from './databaseTransactionScope.service';

/** What DatabaseTransactionScopeFactory offers its takers. */
export interface DatabaseTransactionScopeFactoryContract
    extends Pick<DatabaseTransactionScopeFactory, 'build'> {}

/** Builds the open-transaction tracker; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DatabaseTransactionScopeFactory
    implements DatabaseTransactionScopeFactoryContract
{
    static create(): DatabaseTransactionScope {
        return new DatabaseTransactionScopeFactory().build();
    }

    build(): DatabaseTransactionScope {
        return new DatabaseTransactionScope();
    }
}
