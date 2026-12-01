import {Injectable} from '@nestjs/common';

import {McpCorrelation} from '../../modules/ai-assistant/application/services/ai/mcpCorrelation';

import type {AuditCallContext} from '../../modules/audit/audit.module';

/** Audit's call-context port over the MCP correlation store. */
@Injectable()
export class AuditCallContextAdapter implements AuditCallContext {
    public constructor(private readonly correlation: McpCorrelation) {}

    public correlationId(): string | undefined {
        return this.correlation.currentCorrelationId();
    }
}
