import {Injectable} from '@nestjs/common';

import {configRc} from '../../platform/config';
import * as postgres from '../../platform/database/PostgresProvider';

/** The Postgres singleton as a Nest provider; app's shutdown path closes it. */
@Injectable()
export class PostgresInfra {
    public async connect(): Promise<void> {
        await postgres.initDatabase(configRc.internalStorage);
    }
}
