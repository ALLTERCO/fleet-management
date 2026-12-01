import {Injectable} from '@nestjs/common';

import {DbCheckoutGateOptions} from '../types/databaseDbCheckoutGate.types';
import {DbCheckoutGate} from './databaseDbCheckoutGate.service';

/** What DbCheckoutGateFactory offers its takers. */
export interface DbCheckoutGateFactoryContract
    extends Pick<DbCheckoutGateFactory, 'create'> {}

/** Builds the gate of one pool. */
@Injectable()
export class DbCheckoutGateFactory implements DbCheckoutGateFactoryContract {
    create(options: DbCheckoutGateOptions): DbCheckoutGate {
        return new DbCheckoutGate(options);
    }
}
