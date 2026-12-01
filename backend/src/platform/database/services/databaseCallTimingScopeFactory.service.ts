import {Injectable} from '@nestjs/common';

import {DatabaseCallTimingScope} from './databaseCallTimingScope.service';

/** What DatabaseCallTimingScopeFactory offers its takers. */
export interface DatabaseCallTimingScopeFactoryContract
    extends Pick<DatabaseCallTimingScopeFactory, 'build'> {}

/** Builds the call timing scope; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DatabaseCallTimingScopeFactory
    implements DatabaseCallTimingScopeFactoryContract
{
    static create(): DatabaseCallTimingScope {
        return new DatabaseCallTimingScopeFactory().build();
    }

    build(): DatabaseCallTimingScope {
        return new DatabaseCallTimingScope();
    }
}
