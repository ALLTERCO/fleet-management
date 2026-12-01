import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {MAIL_DESCRIBE} from '../../../../../types/api/mail';
import {MailSendParamsDto} from '../../../../../types/api/mail.dto';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {
    createDirectEmailTransport,
    type DirectEmailTransport,
    type DirectEmailTransportOptions,
    type EmailMessage
} from '../email/EmailProvider';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

export interface MailComponentConfig {
    enable: boolean;
    transport?: DirectEmailTransportOptions;
}

@Injectable()
export default class MailComponent extends Component<MailComponentConfig> {
    #transport?: DirectEmailTransport;
    #verifyResponse: boolean | null = null;
    #verifyTs = 0;
    #verifyError: Error | null = null;

    constructor(private readonly identityAccess: IdentityAccessFacade) {
        super('mail');
    }

    // Permission checks: Component runs each one with the component as `this`.
    private static canUsePlatformAdmin(
        this: MailComponent,
        sender: Caller
    ): boolean {
        return this.identityAccess.canUsePlatformAdmin(sender);
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return MAIL_DESCRIBE;
    }

    // Mail.Send uses instance-wide SMTP identity — provider support only.
    // Tenants use the org-scoped Notifications namespace for app email.
    @Component.Expose('Send')
    @Component.CheckPermissions(MailComponent.canUsePlatformAdmin)
    async sendMail(params: unknown) {
        const v = validateOrThrow<EmailMessage>(params, MailSendParamsDto);
        if (!this.config.enable) {
            throw RpcError.MethodNotFound();
        }
        if (!this.#transport) {
            throw RpcError.Unavailable('mail_transport', 'not configured');
        }
        return await this.#transport.sendMail(v);
    }

    override getStatus() {
        return {
            verify: this.#verifyResponse,
            verifyTs: this.#verifyTs,
            verifyError: this.#verifyError
        };
    }

    protected override configChanged() {
        if (this.config.transport) {
            this.#transport = createDirectEmailTransport(this.config.transport);
            this.#transport
                .verify()
                .then(() => {
                    this.#verifyTs = Date.now();
                    this.#verifyError = null;
                    this.#verifyResponse = true;
                })
                .catch((error: Error) => {
                    this.#verifyTs = Date.now();
                    this.#verifyError = error;
                    this.#verifyResponse = false;
                });
        }
    }

    protected override checkConfigKey(key: string, value: any) {
        switch (key) {
            case 'enable':
                return typeof value === 'boolean';

            case 'transport':
                return value && typeof value === 'object';
            default:
                return super.checkConfigKey(key, value);
        }
    }

    protected override getDefaultConfig() {
        return {enable: false};
    }
}
