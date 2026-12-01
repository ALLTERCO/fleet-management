// identity-access's authorization audit writes for other modules (TARGET 6.4): every method forwards to
// today's audit writer; nothing is kept here and nothing runs at construction.
import {Injectable} from '@nestjs/common';

import * as AuthzAuditWriter from '../../application/services/authz/audit/AuthzAuditWriter';

/** The audit rows other modules write from class code. */
@Injectable()
export class IdentityAccessAuditFacade {
    /** Forwards to AuthzAuditWriter.authzAuditActor. */
    public authzAuditActor(
        ...args: Parameters<typeof AuthzAuditWriter.authzAuditActor>
    ) {
        return AuthzAuditWriter.authzAuditActor(...args);
    }

    /** Writes the audit row of an alert instance change. */
    public writeAlertInstanceEvent(
        ...args: Parameters<
            ReturnType<
                typeof AuthzAuditWriter.readyAuthzAuditWriter
            >['writeAlertInstanceEvent']
        >
    ) {
        return AuthzAuditWriter.readyAuthzAuditWriter().writeAlertInstanceEvent(
            ...args
        );
    }

    /** Writes the audit row of a notification destination change. */
    public writeNotificationDestinationEvent(
        ...args: Parameters<
            ReturnType<
                typeof AuthzAuditWriter.readyAuthzAuditWriter
            >['writeNotificationDestinationEvent']
        >
    ) {
        return AuthzAuditWriter.readyAuthzAuditWriter().writeNotificationDestinationEvent(
            ...args
        );
    }

    /** Writes the audit row of a notification email template change. */
    public writeNotificationTemplateEvent(
        ...args: Parameters<
            ReturnType<
                typeof AuthzAuditWriter.readyAuthzAuditWriter
            >['writeNotificationTemplateEvent']
        >
    ) {
        return AuthzAuditWriter.readyAuthzAuditWriter().writeNotificationTemplateEvent(
            ...args
        );
    }

    /** Writes the audit row of a certificate change. */
    public writeCertificateEvent(
        ...args: Parameters<
            ReturnType<
                typeof AuthzAuditWriter.readyAuthzAuditWriter
            >['writeCertificateEvent']
        >
    ) {
        return AuthzAuditWriter.readyAuthzAuditWriter().writeCertificateEvent(
            ...args
        );
    }

    /** Writes the audit row of a device credential change. */
    public writeCredentialEvent(
        ...args: Parameters<
            ReturnType<
                typeof AuthzAuditWriter.readyAuthzAuditWriter
            >['writeCredentialEvent']
        >
    ) {
        return AuthzAuditWriter.readyAuthzAuditWriter().writeCredentialEvent(
            ...args
        );
    }
}
