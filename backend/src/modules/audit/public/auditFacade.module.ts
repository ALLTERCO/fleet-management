// What other modules import to use audit's functions. Small on purpose: no
// controllers, Redis or drainer, so a module's tests do not boot the audit
// module. AuditModule re-exports it, so the app shares one instance.
import {Module} from '@nestjs/common';
import {RegistryModule} from '@platform/rpc/rpc-core.module';

import {AuditActionProvenance} from '../application/services/auditActionProvenance.service';
import {AuditLog} from '../application/services/auditLog.service';
import {setAuditLog} from '../application/services/ports/auditLog.slot';
import {AuditParamExtras} from '../application/utils/auditParamExtras.util';
import {AuditFacade} from './facade/audit.facade';

/** Audit's facade, action provenance, param-extras store and queue. */
@Module({
    imports: [RegistryModule],
    providers: [
        AuditParamExtras,
        AuditActionProvenance,
        AuditLog,
        {
            provide: 'AUDIT_LOG_SLOT',
            useFactory: (instance: AuditLog) => {
                setAuditLog(instance);
            },
            inject: [AuditLog]
        },
        AuditFacade
    ],
    exports: [AuditParamExtras, AuditActionProvenance, AuditLog, AuditFacade]
})
export class AuditFacadeModule {}
