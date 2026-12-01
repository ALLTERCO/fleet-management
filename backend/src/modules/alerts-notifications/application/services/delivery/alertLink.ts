// Shared "Open alert" link helper. One env, every adapter.

import {envStr} from '../../../../../platform/config/envReader';

export function alertLinkBase(): string {
    return envStr('FM_ALERT_LINK_BASE', '');
}

export function alertHref(alertId: number | null | undefined): string {
    const base = alertLinkBase();
    if (!base || alertId == null) return '';
    const separator = base.includes('?') ? '&' : '?';
    return `${base.replace(/\/+$/, '')}${separator}instance=${alertId}`;
}
