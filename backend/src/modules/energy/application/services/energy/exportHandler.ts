/** Filename-to-user binding is in exportOwnership; no URL token, so no log or Referer leak */

import {exportOwnership} from '@platform/redis/services/redisServices.service';
import RpcError from '@platform/rpc/types/RpcError';

import {
    EXPORT_OWNERSHIP_TTL_SEC,
    parseExportPrincipal
} from '../../utils/energyExportHandler.util';

import type {ExportPrincipal} from '../../../public/types/energy.exportJob.types';

export async function isExportOwner(
    filename: string,
    userId: string,
    organizationId?: string
): Promise<boolean> {
    const owner = await exportOwnership.get(filename);
    if (owner === null) return false;
    const principal = parseExportPrincipal(owner);
    if (!principal) return owner === userId;
    return (
        principal.userId === userId &&
        typeof organizationId === 'string' &&
        principal.organizationId === organizationId
    );
}

export async function bindExportPrincipal(
    filename: string,
    principal: ExportPrincipal,
    ttlSec: number = EXPORT_OWNERSHIP_TTL_SEC
): Promise<void> {
    if (!principal.userId || !principal.organizationId) {
        throw RpcError.InvalidParams(
            'report artifact binding requires an authenticated organization principal'
        );
    }
    await exportOwnership.set(filename, JSON.stringify(principal), ttlSec);
}

export async function unbindExportOwner(filename: string): Promise<void> {
    await exportOwnership.delete(filename);
}

// Optional ttlSec overrides the 24h default for shorter retention
export async function bindExportOwner(
    filename: string,
    userId: string | undefined,
    ttlSec: number = EXPORT_OWNERSHIP_TTL_SEC
): Promise<void> {
    if (!userId) {
        throw RpcError.InvalidParams(
            'export owner binding requires an authenticated user'
        );
    }
    await exportOwnership.set(filename, userId, ttlSec);
}
