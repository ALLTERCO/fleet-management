import {Injectable} from '@nestjs/common';

import {DatabaseStatistics} from './databaseStatistics.service';

/** What DatabaseStatisticsFactory offers its takers. */
export interface DatabaseStatisticsFactoryContract
    extends Pick<DatabaseStatisticsFactory, 'build'> {}

/** Builds the statistics refresher; the slot calls it because callers run before Nest boots. */
@Injectable()
export class DatabaseStatisticsFactory
    implements DatabaseStatisticsFactoryContract
{
    static create(): DatabaseStatistics {
        return new DatabaseStatisticsFactory().build();
    }

    build(): DatabaseStatistics {
        return new DatabaseStatistics();
    }
}
