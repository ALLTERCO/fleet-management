// Node-RED calls share one service user, so flow headers name the source in audit; ALS as the row is written deep.

import {AsyncLocalStorage} from 'node:async_hooks';

import {Injectable} from '@nestjs/common';

import {readAutomationSource} from '../../utils/automationSourceContext.util';
import {isNodeRedServiceUser} from '../../utils/nodeRed/serviceIdentity.utils';

import type {AutomationSource} from '@modules/audit/public/types/audit.types';
import type {user_t} from '@platform/rpc/types';
import type {HeaderBag} from '../../types/automationSourceContext.types';

/** What the automation source context offers its takers. */
interface AutomationSourceContextContract {
    automationSourceForCaller(caller: {
        user?: user_t;
        headers: HeaderBag;
    }): AutomationSource | undefined;
    withAutomationSource<T>(
        source: AutomationSource | undefined,
        fn: () => Promise<T>
    ): Promise<T>;
    currentAutomationSource(): AutomationSource | undefined;
}

/** The flow that made the current call; one per process, from Nest. */
@Injectable()
export class AutomationSourceContext
    implements AutomationSourceContextContract
{
    private readonly storage = new AsyncLocalStorage<AutomationSource>();

    /** Only the Node-RED service account may tag its calls; anyone else is ignored. */
    public automationSourceForCaller(caller: {
        user?: user_t;
        headers: HeaderBag;
    }): AutomationSource | undefined {
        if (!isNodeRedServiceUser(caller.user)) return undefined;
        return readAutomationSource(caller.headers);
    }

    /** Runs `fn` with every audit row inside it tagged with `source`. */
    public withAutomationSource<T>(
        source: AutomationSource | undefined,
        fn: () => Promise<T>
    ): Promise<T> {
        return source ? this.storage.run(source, fn) : fn();
    }

    /** The current call's source, or undefined when Node-RED did not make it. */
    public currentAutomationSource(): AutomationSource | undefined {
        return this.storage.getStore();
    }
}
