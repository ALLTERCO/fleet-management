// Address classes that delivery must not reach by default. One source of
// truth for HTTP delivery and the SMTP guard.

import * as net from 'node:net';

import {Injectable} from '@nestjs/common';

// IANA special-purpose registries (IPv4 and IPv6, read 2026-10-13). Only the
// ranges the hand-written rules below do not already cover. CGNAT 100.64/10,
// NAT64 64:ff9b::/96 and 6to4 2002::/16 are handled by those rules.
const EXTRA_IPV4: ReadonlyArray<readonly [string, number]> = [
    ['192.0.0.0', 24], // IETF protocol assignments
    ['192.0.2.0', 24], // TEST-NET-1
    ['192.88.99.0', 24], // deprecated 6to4 relay anycast
    ['198.18.0.0', 15], // benchmarking
    ['198.51.100.0', 24], // TEST-NET-2
    ['203.0.113.0', 24] // TEST-NET-3
];
const EXTRA_IPV6: ReadonlyArray<readonly [string, number]> = [
    ['64:ff9b:1::', 48], // local-use NAT64
    ['100::', 64], // discard-only
    ['100:0:0:1::', 64], // dummy prefix
    ['2001::', 23], // IETF protocol assignments, includes Teredo
    ['2001:db8::', 32], // documentation
    ['3fff::', 20], // documentation
    ['5f00::', 16], // SRv6 SIDs
    ['ff00::', 8] // multicast, RFC 4291
];

// Expand an IPv6 literal (incl. '::' compression and an embedded IPv4 tail)
// to its 16 bytes. null on anything net.isIPv6 wouldn't accept — callers
// fail closed on null.
function ipv6ToBytes(ip: string): number[] | null {
    let text = ip.toLowerCase();
    // A dotted tail (e.g. ::ffff:1.2.3.4) becomes two hex groups.
    const lastColon = text.lastIndexOf(':');
    if (text.slice(lastColon + 1).includes('.')) {
        const v4 = text
            .slice(lastColon + 1)
            .split('.')
            .map((p) => Number(p));
        if (
            v4.length !== 4 ||
            v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
        ) {
            return null;
        }
        const hi = ((v4[0] << 8) | v4[1]).toString(16);
        const lo = ((v4[2] << 8) | v4[3]).toString(16);
        text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
    }
    const halves = text.split('::');
    if (halves.length > 2) return null;
    const head = halves[0] ? halves[0].split(':') : [];
    const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    const groups =
        halves.length === 2
            ? [
                  ...head,
                  ...Array(8 - head.length - tail.length).fill('0'),
                  ...tail
              ]
            : head;
    if (groups.length !== 8) return null;
    const bytes: number[] = [];
    for (const g of groups) {
        const v = Number.parseInt(g, 16);
        if (!Number.isInteger(v) || v < 0 || v > 0xffff || g === '')
            return null;
        bytes.push((v >> 8) & 0xff, v & 0xff);
    }
    return bytes;
}

// Pull any embedded IPv4 out of an IPv6 address so the v4 rules apply:
// IPv4-mapped (::ffff:v4), IPv4-compatible (::v4), NAT64 (64:ff9b::v4),
// and 6to4 (2002:v4::). Returns null when none is embedded.
function embeddedIPv4(b: number[]): string | null {
    const tail = `${b[12]}.${b[13]}.${b[14]}.${b[15]}`;
    const first10Zero = b.slice(0, 10).every((x) => x === 0);
    if (first10Zero && b[10] === 0xff && b[11] === 0xff) return tail; // mapped
    if (b.slice(0, 12).every((x) => x === 0)) return tail; // compatible / ::1 / ::
    if (
        b[0] === 0x00 &&
        b[1] === 0x64 &&
        b[2] === 0xff &&
        b[3] === 0x9b &&
        b.slice(4, 12).every((x) => x === 0)
    ) {
        return tail; // NAT64 64:ff9b::/96
    }
    if (b[0] === 0x20 && b[1] === 0x02) {
        return `${b[2]}.${b[3]}.${b[4]}.${b[5]}`; // 6to4 2002::/16
    }
    return null;
}

/** The IPv4 inside a wrapped IPv6 address, or the input unchanged. */
export function unwrapEmbeddedIPv4(ip: string): string {
    if (net.isIPv6(ip)) {
        const b = ipv6ToBytes(ip);
        const v4 = b ? embeddedIPv4(b) : null;
        if (v4 !== null) return v4;
    }
    return ip;
}

/** What SpecialPurposeRanges offers its takers. */
export interface SpecialPurposeRangesContract
    extends Pick<
        SpecialPurposeRanges,
        | 'blockListBuildsForTests'
        | 'isPrivateIPv4'
        | 'isPrivateIPv6'
        | 'isSpecialPurposeAddress'
    > {}

@Injectable()
export class SpecialPurposeRanges implements SpecialPurposeRangesContract {
    private blockListBuilds = 0;

    private readonly extraBlocks = this.buildExtraBlockList();

    // Built once at module load; a check never allocates a list.
    private buildExtraBlockList(): net.BlockList {
        this.blockListBuilds += 1;
        const list = new net.BlockList();
        for (const [net4, prefix] of EXTRA_IPV4) {
            list.addSubnet(net4, prefix, 'ipv4');
        }
        for (const [net6, prefix] of EXTRA_IPV6) {
            list.addSubnet(net6, prefix, 'ipv6');
        }
        return list;
    }

    blockListBuildsForTests(): number {
        return this.blockListBuilds;
    }

    private inExtraBlocks(ip: string, family: 'ipv4' | 'ipv6'): boolean {
        try {
            return this.extraBlocks.check(ip, family);
        } catch {
            return true; // fail closed
        }
    }

    isPrivateIPv4(ip: string): boolean {
        const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
        if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p))) {
            return true; // bad parse → reject
        }
        const [a, b] = parts;
        if (a === 10) return true;
        if (a === 127) return true;
        if (a === 0) return true;
        if (a === 169 && b === 254) return true; // link-local, AWS/GCP metadata
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
        if (a >= 224) return true; // multicast + reserved
        return this.inExtraBlocks(ip, 'ipv4');
    }

    isPrivateIPv6(ip: string): boolean {
        const b = ipv6ToBytes(ip);
        if (!b) return true; // unparseable → reject (fail closed)
        if (b.every((x, i) => x === (i === 15 ? 1 : 0))) return true; // ::1 loopback
        if (b.every((x) => x === 0)) return true; // :: unspecified
        if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
        if ((b[0] & 0xfe) === 0xfc) return true; // fc00::/7 unique-local
        const v4 = embeddedIPv4(b);
        if (v4 !== null) return this.isPrivateIPv4(v4);
        return this.inExtraBlocks(ip, 'ipv6');
    }

    /** True for any address that is not a normal public unicast address.
     *  Anything that does not parse counts as special (fail closed). */
    isSpecialPurposeAddress(ip: string): boolean {
        const family = net.isIP(ip);
        if (family === 4) return this.isPrivateIPv4(ip);
        if (family === 6) return this.isPrivateIPv6(ip);
        return true;
    }
}
