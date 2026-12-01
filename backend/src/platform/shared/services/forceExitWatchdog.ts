import {Injectable} from '@nestjs/common';

import {getLogger} from './logging/logger';

/** What shutdown asks of the watchdog; ForceExitWatchdog implements it. */
export interface ForceExitWatchdogPort {
    armForceExit(ms: number, exitCode: number): NodeJS.Timeout;
}

/** Arms the shutdown force-exit; built with `new` because it must run after a failed boot, with no Nest context to depend on. */
@Injectable()
export class ForceExitWatchdog implements ForceExitWatchdogPort {
    private readonly logger = getLogger('shutdown');

    // Arm a force-exit so a hung shutdown step cannot strand the process with an
    // already-released port (which no orchestrator would restart). Unref'd so it
    // never keeps an otherwise-idle process alive; clearTimeout it on clean exit.
    public armForceExit(ms: number, exitCode: number): NodeJS.Timeout {
        const timer = setTimeout(() => {
            this.logger.fatal('Shutdown watchdog fired — forcing exit');
            process.exit(exitCode);
        }, ms);
        timer.unref();
        return timer;
    }
}
