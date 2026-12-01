import {Injectable} from '@nestjs/common';

import {configRc} from '../index';
import {tuning} from '../tuning';

/** What AppConfig offers its takers. */
export interface AppConfigContract extends Pick<AppConfig, 'tuning' | 'rc'> {}

/** The loaded configuration as a Nest provider. */
@Injectable()
export class AppConfig implements AppConfigContract {
    public readonly tuning = tuning;
    public readonly rc = configRc;
}
