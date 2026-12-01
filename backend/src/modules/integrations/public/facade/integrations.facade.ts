// No other module reaches integrations through a door yet, so the facade has no methods.
import {Injectable} from '@nestjs/common';

/** What other modules take from integrations. */
@Injectable()
export class IntegrationsFacade {}

/** Temporary bridge for callers that are not Nest-injected yet (door run). */
export const integrations = new IntegrationsFacade();
