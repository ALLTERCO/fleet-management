import {Injectable} from '@nestjs/common';

import {getLogger} from '../../shared/services/logging/logger';
import {getLevel, setLevel} from './samplers';

/** What ObservabilityControl offers its takers. */
export interface ObservabilityControlContract
    extends Pick<
        ObservabilityControl,
        | 'isEnabled'
        | 'enable'
        | 'disable'
        | 'getCounterResetEpoch'
        | 'markReset'
    > {}

/** Turns observability on and off and counts the resets that clients use to drop stale rates. */
@Injectable()
export class ObservabilityControl implements ObservabilityControlContract {
    private readonly logger = getLogger('Observability');
    private counterResetEpoch = 0;

    isEnabled(): boolean {
        return getLevel() > 0;
    }

    enable(): void {
        if (getLevel() >= 2) return;
        setLevel(2);
        this.logger.info('Observability enabled');
    }

    disable(reset: () => void): void {
        if (getLevel() === 0) return;
        setLevel(0);
        reset();
        this.logger.info('Observability disabled');
    }

    getCounterResetEpoch(): number {
        return this.counterResetEpoch;
    }

    markReset(): void {
        this.counterResetEpoch++;
    }
}
