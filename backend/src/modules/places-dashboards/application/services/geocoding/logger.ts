import {Injectable} from '@nestjs/common';
import {getLogger} from '@platform/shared/services/logging/logger';

/** What Logger offers its takers. */
interface LoggerContract extends Pick<Logger, 'logger'> {}

@Injectable()
export class Logger implements LoggerContract {
    readonly logger = getLogger('geocoding');
}
