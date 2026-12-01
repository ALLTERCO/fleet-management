// places-dashboards' frontend build for other modules (TARGET 6.4): holds the one Nest Frontend instance and keeps no state of its own.
import {Injectable} from '@nestjs/common';

import {Frontend} from '../../application/services/Frontend';

/** Rebuilds the frontend bundle. */
@Injectable()
export class PlacesDashboardsFrontendFacade {
    constructor(private readonly frontend: Frontend) {}

    /** Forwards to Frontend.rebuild. */
    public rebuild(
        ...args: Parameters<Frontend['rebuild']>
    ): ReturnType<Frontend['rebuild']> {
        return this.frontend.rebuild(...args);
    }
}
