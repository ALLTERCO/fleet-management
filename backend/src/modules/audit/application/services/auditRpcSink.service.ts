import {Injectable} from '@nestjs/common';

import {AuditCallContext} from '../../public/ports/audit.callContext.port';
import {buildRpcAuditEvent} from '../utils/auditEventBuilders.util';
import {AuditParamExtras} from '../utils/auditParamExtras.util';
import {AuditLog} from './auditLog.service';

import type {RpcAuditCall, RpcAuditSink} from '@platform/rpc/types/rpcPorts';

/** rpc-core's audit port: one row per call on the audit queue. */
@Injectable()
export class AuditRpcSink implements RpcAuditSink {
    public constructor(
        private readonly auditLog: AuditLog,
        private readonly callContext: AuditCallContext,
        private readonly extras: AuditParamExtras
    ) {}

    public currentCorrelationId(): string | undefined {
        return this.callContext.correlationId();
    }

    public recordCall(call: RpcAuditCall): void {
        this.auditLog.log(
            buildRpcAuditEvent({
                ...call,
                params: this.extras.withAuditExtras(call.params)
            })
        );
    }
}
