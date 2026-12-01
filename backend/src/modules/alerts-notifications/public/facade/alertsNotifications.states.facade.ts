// alerts-notifications' alert-state facade: the state lists other modules ask for.
// Stateless and without dependencies, so code outside Nest may build it with new.
import {Injectable} from '@nestjs/common';

import {ALERT_STATES_NEEDING_ATTENTION} from '../../application/utils/alert/states';

/** What other modules take from alerts-notifications about alert states. */
@Injectable()
export class AlertsNotificationsStatesFacade {
    /** The alert states that still want a person to look (the same list every time). */
    public statesNeedingAttention(): typeof ALERT_STATES_NEEDING_ATTENTION {
        return ALERT_STATES_NEEDING_ATTENTION;
    }
}
