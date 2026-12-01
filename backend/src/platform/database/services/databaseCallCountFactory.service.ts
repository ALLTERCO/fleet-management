import {Injectable} from '@nestjs/common';

import {DatabaseCallCount} from './databaseCallCount.service';

/** What DatabaseCallCountFactory offers its takers. */
export interface DatabaseCallCountFactoryContract
    extends Pick<DatabaseCallCountFactory, 'build'> {}

/** Builds the database call counter; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DatabaseCallCountFactory
    implements DatabaseCallCountFactoryContract
{
    static create(): DatabaseCallCount {
        return new DatabaseCallCountFactory().build();
    }

    build(): DatabaseCallCount {
        return new DatabaseCallCount();
    }
}
