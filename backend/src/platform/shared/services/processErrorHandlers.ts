import {Injectable} from '@nestjs/common';

import * as Observability from '../../observability/Observability';
import {getLogger} from './logging/logger';

/** What boot asks of the process error handlers; ProcessErrorHandlers implements it. */
export interface ProcessErrorHandlersPort {
    handleUnhandledRejection(reason: unknown, promise: unknown): void;
    makeUncaughtExceptionHandler(
        onFatal: () => void
    ): (reason: unknown, origin: unknown) => void;
}

/** The process-level error handlers; built with `new` because the app boot registers them before Nest boots. */
@Injectable()
export class ProcessErrorHandlers implements ProcessErrorHandlersPort {
    private readonly logger = getLogger();

    // Non-fatal: a stray rejection is usually a transient blip; crashing would
    // turn it into a crash loop.
    public handleUnhandledRejection(reason: unknown, promise: unknown): void {
        this.logger.error('unhandledRejection', reason, promise);
        Observability.incrementCounter('process_unhandled_rejection_total');
    }

    // Fatal: an uncaught exception leaves the process in an undefined state.
    // onFatal is injected so the handler stays testable.
    public makeUncaughtExceptionHandler(
        onFatal: () => void
    ): (reason: unknown, origin: unknown) => void {
        return (reason, origin) => {
            this.logger.error('uncaughtException', reason, origin);
            Observability.incrementCounter('process_uncaught_exception_total');
            onFatal();
        };
    }
}
