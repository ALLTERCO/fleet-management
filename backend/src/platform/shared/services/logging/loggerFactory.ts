import {Injectable} from '@nestjs/common';

import {type CategoryLogger, getLogger} from './logger';

/** The shared logger as a Nest provider: one logger per category. */
@Injectable()
export class LoggerFactory {
    public get(category: string): CategoryLogger {
        return getLogger(category);
    }
}
