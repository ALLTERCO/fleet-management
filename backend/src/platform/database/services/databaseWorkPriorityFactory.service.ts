import {Injectable} from '@nestjs/common';

import {DatabaseWorkPriority} from './databaseWorkPriority.service';

/** What DatabaseWorkPriorityFactory offers its takers. */
export interface DatabaseWorkPriorityFactoryContract
    extends Pick<DatabaseWorkPriorityFactory, 'build'> {}

/** Builds the database work priority tracker; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DatabaseWorkPriorityFactory
    implements DatabaseWorkPriorityFactoryContract
{
    static create(): DatabaseWorkPriority {
        return new DatabaseWorkPriorityFactory().build();
    }

    build(): DatabaseWorkPriority {
        return new DatabaseWorkPriority();
    }
}
