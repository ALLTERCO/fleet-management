import {Inject, Injectable} from '@nestjs/common';
import {DomainError} from '@platform/shared/errors/domainError';

import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {distinctShellyIDs} from '../utils/firmwareDeviceIds.utils';

import type {Caller} from '@platform/rpc/Caller';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {ManualUpdateLock} from '../types/firmware.types';

/** Per-device firmware update locks held by manual updates and update jobs. */
@Injectable()
export class FirmwareLockService {
    private readonly locks = new Map<string, ManualUpdateLock>();
    private readonly socketIds = new WeakMap<object, string>();
    private socketCounter = 0;

    public constructor(
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger
    ) {}

    public registerManualUpdate(
        sender: Caller,
        requested: readonly string[],
        ownerToken: string | undefined,
        ttlMs: unknown
    ): {locked: string[]} {
        const shellyIDs = distinctShellyIDs(requested);
        if (shellyIDs.length === 0) {
            return {locked: []};
        }

        this.prune();
        const owner = this.ownerOf(sender, ownerToken);
        const busyShellyIDs = shellyIDs.filter((shellyID) => {
            const existing = this.locks.get(shellyID);
            // Allow same owner to re-lock (refresh TTL for retry)
            return Boolean(existing && existing.ownerKey !== owner.key);
        });
        if (busyShellyIDs.length > 0) {
            throw new DomainError('ResourceConflict', {
                message: `Firmware update already in progress for device(s): ${busyShellyIDs.join(', ')}`,
                details: {
                    resourceType: 'firmware_update_lock',
                    shellyIDs: busyShellyIDs
                }
            });
        }

        const requestedTtl =
            typeof ttlMs === 'number' && Number.isFinite(ttlMs)
                ? ttlMs
                : 20 * 60 * 1000;
        const ttl = Math.max(60_000, Math.min(requestedTtl, 30 * 60 * 1000));
        const expiresAt = Date.now() + ttl;

        for (const shellyID of shellyIDs) {
            this.locks.set(shellyID, {
                expiresAt,
                ownerKey: owner.key,
                ownerLabel: owner.label
            });
        }

        this.logger.info(
            'Registered manual firmware update locks for %d device(s) by %s',
            shellyIDs.length,
            owner.label
        );
        return {locked: [...shellyIDs]};
    }

    public unregisterManualUpdate(
        sender: Caller,
        requested: readonly string[],
        ownerToken: string | undefined
    ): {released: string[]} {
        const shellyIDs = distinctShellyIDs(requested);
        const released: string[] = [];
        const owner = this.ownerOf(sender, ownerToken);

        for (const shellyID of shellyIDs) {
            const existingLock = this.locks.get(shellyID);
            if (existingLock?.ownerKey === owner.key) {
                this.locks.delete(shellyID);
                released.push(shellyID);
            }
        }

        if (released.length > 0) {
            this.logger.info(
                'Released manual firmware update locks for %d device(s) by %s',
                released.length,
                owner.label
            );
        }

        return {released};
    }

    public prune(now = Date.now()): void {
        for (const [shellyID, lock] of this.locks.entries()) {
            if (lock.expiresAt <= now) {
                this.locks.delete(shellyID);
            }
        }
    }

    public isLocked(shellyID: string): boolean {
        this.prune();
        return this.locks.has(shellyID);
    }

    public acquire(
        shellyIDs: readonly string[],
        ownerKey: string,
        ownerLabel: string
    ): void {
        this.prune();
        const busyShellyIDs = shellyIDs.filter((shellyID) => {
            const existing = this.locks.get(shellyID);
            return Boolean(existing && existing.ownerKey !== ownerKey);
        });
        if (busyShellyIDs.length > 0) {
            throw new DomainError('ResourceConflict', {
                message: `Firmware update already in progress for device(s): ${busyShellyIDs.join(', ')}`,
                details: {
                    resourceType: 'firmware_update_lock',
                    shellyIDs: busyShellyIDs
                }
            });
        }
        const expiresAt = Date.now() + 30 * 60 * 1000;
        for (const shellyID of shellyIDs) {
            this.locks.set(shellyID, {
                expiresAt,
                ownerKey,
                ownerLabel
            });
        }
    }

    public release(shellyIDs: readonly string[], ownerKey: string): void {
        for (const shellyID of shellyIDs) {
            const existing = this.locks.get(shellyID);
            if (existing?.ownerKey === ownerKey) {
                this.locks.delete(shellyID);
            }
        }
    }

    private ownerOf(
        sender: Caller,
        ownerToken?: string
    ): {
        key: string;
        label: string;
    } {
        const normalizedOwnerToken =
            typeof ownerToken === 'string' &&
            /^[a-zA-Z0-9._:-]{1,120}$/.test(ownerToken.trim())
                ? ownerToken.trim()
                : undefined;
        const username = sender.getUser()?.username?.trim();
        if (username) {
            return {
                key: normalizedOwnerToken
                    ? `user:${username.toLowerCase()}:${normalizedOwnerToken}`
                    : `user:${username.toLowerCase()}`,
                label: username
            };
        }

        if (normalizedOwnerToken) {
            return {
                key: `token:${normalizedOwnerToken}`,
                label: normalizedOwnerToken
            };
        }

        const socket = sender.getSocket();
        if (socket) {
            let socketId = this.socketIds.get(socket);
            if (!socketId) {
                this.socketCounter += 1;
                socketId = `socket:${this.socketCounter}`;
                this.socketIds.set(socket, socketId);
            }
            return {
                key: socketId,
                label: socketId
            };
        }

        const group = sender.getGroup();
        return {
            key: `group:${group}`,
            label: group
        };
    }
}
