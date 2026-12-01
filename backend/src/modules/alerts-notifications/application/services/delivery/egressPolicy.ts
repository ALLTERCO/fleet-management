// One decision for every outbound delivery target (HTTP and SMTP): may Fleet
// connect to this resolved address? Operator config only; a tenant cannot
// widen it.

import * as net from 'node:net';

import {Injectable} from '@nestjs/common';

import {
    type DeploymentMode,
    peekDeploymentMode
} from '../../../../../platform/config/services/configDeploymentMode.service';
import {tuning} from '../../../../../platform/config/tuning';
import {incrementCounter} from '../../../../../platform/observability/services/counters';
import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {SpecialPurposeRanges, unwrapEmbeddedIPv4} from './specialPurposeRanges';

/** Thrown for every policy denial. The `SSRF:` prefix makes the failure
 *  classifier mark it permanent; the text names no host or address. */
export const EGRESS_DENIED_CODE = 'egress_denied';

export class EgressDeniedError extends Error {
    readonly code = EGRESS_DENIED_CODE;
    constructor() {
        super('SSRF: destination not allowed');
        this.name = 'EgressDeniedError';
    }
}

// No setting can open these. 100.100.100.200 (Alibaba metadata) and
// 192.0.0.192 (Oracle Cloud metadata) are Fleet's own choice, not an IANA rule.
function buildAlwaysDeny(): net.BlockList {
    const list = new net.BlockList();
    list.addSubnet('169.254.0.0', 16, 'ipv4'); // link-local, AWS/GCP/Azure metadata
    list.addSubnet('0.0.0.0', 8, 'ipv4');
    list.addSubnet('224.0.0.0', 4, 'ipv4'); // multicast
    list.addAddress('255.255.255.255', 'ipv4'); // broadcast
    list.addAddress('168.63.129.16', 'ipv4'); // Azure WireServer
    list.addAddress('100.100.100.200', 'ipv4');
    list.addAddress('192.0.0.192', 'ipv4');
    list.addAddress('fd00:ec2::254', 'ipv6'); // AWS IMDS over IPv6
    list.addSubnet('ff00::', 8, 'ipv6'); // multicast
    return list;
}
const alwaysDeny = buildAlwaysDeny();

export function isAlwaysDeniedAddress(address: string): boolean {
    const effective = unwrapEmbeddedIPv4(address);
    const family = net.isIP(effective);
    if (family === 0) return true;
    try {
        return alwaysDeny.check(effective, family === 4 ? 'ipv4' : 'ipv6');
    } catch {
        return true; // fail closed
    }
}

interface ParsedAllowlist {
    source: readonly string[];
    addresses: net.BlockList;
    hosts: ReadonlySet<string>;
    size: number;
}

export type EgressVia = 'public' | 'allowlist' | 'legacy_switch' | 'grace';
export type EgressDecision =
    | {allowed: true; via: EgressVia}
    | {allowed: false; reason: 'always_deny' | 'private'};

export interface EgressOptions {
    /** SMTP only: self-hosted builds may reach private relays for one more release. */
    selfHostedGrace?: boolean;
}

/** What EgressPolicy offers its takers. */
export interface EgressPolicyContract
    extends Pick<
        EgressPolicy,
        | 'setPrivateAllowlistForTests'
        | 'setLegacyAllowPrivateForTests'
        | 'setDeploymentModeForTests'
        | 'resetEgressWarningsForTests'
        | 'decideEgress'
        | 'logEgressDenied'
    > {}

@Injectable()
export class EgressPolicy implements EgressPolicyContract {
    private readonly logger = getLogger('delivery-egress');

    private parsedAllowlist: ParsedAllowlist | null = null;

    private allowlistOverride: readonly string[] | null = null;

    private legacyOverride: boolean | null = null;

    private modeOverride: DeploymentMode | null | undefined;

    private warnedAllowlistIgnored = false;

    private warnedLegacyIgnored = false;

    private warnedLegacy = false;

    constructor(private readonly ranges: SpecialPurposeRanges) {}

    setPrivateAllowlistForTests(list: readonly string[] | null): void {
        this.allowlistOverride = list;
        this.parsedAllowlist = null;
    }

    private parseAllowlist(source: readonly string[]): ParsedAllowlist {
        const addresses = new net.BlockList();
        const hosts = new Set<string>();
        let size = 0;
        for (const raw of source) {
            const entry = raw.trim().toLowerCase();
            const [ip, prefix] = entry.split('/');
            const family = net.isIP(ip);
            try {
                if (family !== 0 && prefix === undefined) {
                    addresses.addAddress(ip, family === 4 ? 'ipv4' : 'ipv6');
                    size += 1;
                } else if (family !== 0 && /^\d{1,3}$/.test(prefix ?? '')) {
                    addresses.addSubnet(
                        ip,
                        Number(prefix),
                        family === 4 ? 'ipv4' : 'ipv6'
                    );
                    size += 1;
                } else if (family === 0 && prefix === undefined && entry) {
                    hosts.add(entry);
                    size += 1;
                } else {
                    this.logger.warn(
                        'FM_DELIVERY_PRIVATE_ALLOWLIST: skipped entry'
                    );
                }
            } catch {
                this.logger.warn(
                    'FM_DELIVERY_PRIVATE_ALLOWLIST: skipped entry'
                );
            }
        }
        return {source, addresses, hosts, size};
    }

    private allowlist(): ParsedAllowlist {
        const source =
            this.allowlistOverride ?? tuning.delivery.privateAllowlist;
        if (!this.parsedAllowlist || this.parsedAllowlist.source !== source) {
            this.parsedAllowlist = this.parseAllowlist(source);
        }
        return this.parsedAllowlist;
    }

    setLegacyAllowPrivateForTests(value: boolean | null): void {
        this.legacyOverride = value;
    }

    private legacyAllowPrivate(): boolean {
        return this.legacyOverride ?? tuning.delivery.legacyAllowPrivateHosts;
    }

    setDeploymentModeForTests(mode: DeploymentMode | null | undefined): void {
        this.modeOverride = mode;
    }

    private currentMode(): DeploymentMode | null {
        return this.modeOverride === undefined
            ? peekDeploymentMode()
            : this.modeOverride;
    }

    resetEgressWarningsForTests(): void {
        this.warnedAllowlistIgnored = false;
        this.warnedLegacyIgnored = false;
        this.warnedLegacy = false;
    }

    /** Decide one resolved address for a destination host (lowercase, no brackets). */
    decideEgress(
        host: string,
        address: string,
        options: EgressOptions = {}
    ): EgressDecision {
        if (isAlwaysDeniedAddress(address)) {
            return {allowed: false, reason: 'always_deny'};
        }
        if (!this.ranges.isSpecialPurposeAddress(address))
            return {allowed: true, via: 'public'};

        const mode = this.currentMode();
        const list = this.allowlist();
        const hasEntries = list.size > 0;
        if (mode === 'shared_saas') {
            if (hasEntries && !this.warnedAllowlistIgnored) {
                this.warnedAllowlistIgnored = true;
                this.logger.warn(
                    'FM_DELIVERY_PRIVATE_ALLOWLIST is ignored in shared_saas'
                );
            }
            if (this.legacyAllowPrivate()) {
                this.warnLegacyIgnoredOnce();
            }
            return {allowed: false, reason: 'private'};
        }
        if (hasEntries && this.allowlisted(list, host, address)) {
            return {allowed: true, via: 'allowlist'};
        }
        if (mode === 'oss') {
            if (this.legacyAllowPrivate()) {
                this.noteLegacy(
                    'FM_DELIVERY_ALLOW_PRIVATE_HOSTS is deprecated'
                );
                return {allowed: true, via: 'legacy_switch'};
            }
            if (options.selfHostedGrace) {
                this.noteLegacy(
                    'private mail relays need FM_DELIVERY_PRIVATE_ALLOWLIST'
                );
                return {allowed: true, via: 'grace'};
            }
        } else if (this.legacyAllowPrivate()) {
            this.warnLegacyIgnoredOnce();
        }
        return {allowed: false, reason: 'private'};
    }

    private allowlisted(
        list: ParsedAllowlist,
        host: string,
        address: string
    ): boolean {
        const effective = unwrapEmbeddedIPv4(address);
        const family = net.isIPv4(effective) ? 'ipv4' : 'ipv6';
        return list.hosts.has(host) || list.addresses.check(effective, family);
    }

    private noteLegacy(message: string): void {
        incrementCounter('delivery_private_legacy_switch_total');
        if (this.warnedLegacy) return;
        this.warnedLegacy = true;
        this.logger.warn(
            '%s; this stays for one release, then list the targets in FM_DELIVERY_PRIVATE_ALLOWLIST',
            message
        );
    }

    private warnLegacyIgnoredOnce(): void {
        if (this.warnedLegacyIgnored) return;
        this.warnedLegacyIgnored = true;
        this.logger.warn(
            'FM_DELIVERY_ALLOW_PRIVATE_HOSTS is ignored in SaaS builds; use FM_DELIVERY_PRIVATE_ALLOWLIST'
        );
    }

    /** Log the operator-side detail of a denial. Tenants only see EgressDeniedError. */
    logEgressDenied(
        host: string,
        address: string,
        reason: 'always_deny' | 'private'
    ): void {
        this.logger.warn(
            'delivery target refused host=%s reason=%s',
            host,
            reason
        );
        this.logger.debug(
            'delivery target refused host=%s address=%s',
            host,
            address
        );
    }
}
