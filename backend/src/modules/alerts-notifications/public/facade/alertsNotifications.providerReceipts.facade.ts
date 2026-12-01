// alerts-notifications' provider delivery receipts for other modules (TARGET 6.4): a plain forwarding facade with no dependencies, so a consumer can list it in its own providers. Nothing is kept here.
import {Injectable} from '@nestjs/common';

import {
    handleProviderReceiptCallback,
    receiptSignatureHeaderName
} from '../../application/services/notification/ProviderReceiptCallback';

/** What the provider receipt route takes from alerts-notifications. */
@Injectable()
export class AlertsNotificationsProviderReceiptsFacade {
    /** Forwards to handleProviderReceiptCallback. */
    public handleProviderReceiptCallback(
        ...args: Parameters<typeof handleProviderReceiptCallback>
    ): ReturnType<typeof handleProviderReceiptCallback> {
        return handleProviderReceiptCallback(...args);
    }

    /** Forwards to receiptSignatureHeaderName. */
    public receiptSignatureHeaderName(): ReturnType<
        typeof receiptSignatureHeaderName
    > {
        return receiptSignatureHeaderName();
    }
}
