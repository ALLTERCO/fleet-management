import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Inject, Injectable} from '@nestjs/common';
import {PermissionPolicy} from '@platform/rpc/types/rpcPorts';
import {
    buildListResponse,
    type ListResponse
} from '@platform/rpc/utils/listResponse';

import {FIRMWARE_LOGGER} from '../types/firmware.tokens';
import {FirmwareSettingsService} from './firmwareSettings.service';

import type {Caller} from '@platform/rpc/Caller';
import type {Logger} from '@platform/shared/types/logging/logger.interfaces';
import type {AutoUpdateMode} from '../types/firmware.types';

/** Per-device auto-update modes and the instance-wide auto-update settings. */
@Injectable()
export class FirmwareAutoUpdateService {
    public constructor(
        private readonly settings: FirmwareSettingsService,
        private readonly permissions: PermissionPolicy,
        @Inject(FIRMWARE_LOGGER) private readonly logger: Logger,
        private readonly identityAccess: IdentityAccessFacade
    ) {}

    public defaultChannel(): 'stable' | 'beta' {
        return this.settings.read().autoUpdateChannel || 'stable';
    }

    public modes(): Record<string, AutoUpdateMode> {
        const config = this.settings.read();
        const rawModes = config.autoUpdateModes;
        if (
            rawModes &&
            typeof rawModes === 'object' &&
            !Array.isArray(rawModes)
        ) {
            const sanitized: Record<string, AutoUpdateMode> = {};
            for (const [shellyID, mode] of Object.entries(rawModes)) {
                if (!shellyID) continue;
                if (mode === 'stable' || mode === 'beta') {
                    sanitized[shellyID] = mode;
                } else if (mode === 'off') {
                    sanitized[shellyID] = 'off';
                }
            }
            return sanitized;
        }

        const defaultChannel = this.defaultChannel();
        return Object.fromEntries(
            (config.autoUpdateDevices || []).map((shellyID) => [
                shellyID,
                defaultChannel
            ])
        );
    }

    public modeForDevice(shellyID: string): AutoUpdateMode {
        return this.modes()[shellyID] || 'off';
    }

    public allowsSystemJob(
        authority: {channel: 'stable' | 'beta'},
        shellyID: string
    ): boolean {
        return this.modeForDevice(shellyID) === authority.channel;
    }

    public async enabledDevices(sender: Caller): Promise<ListResponse<string>> {
        const all = Object.entries(this.modes())
            .filter(([, mode]) => mode !== 'off')
            .map(([shellyID]) => shellyID);
        // Global provider support sees every device; tenant admin only their org.
        const accessible = await sender.filterAccessibleDevices(all);
        const visible = this.identityAccess.canCrossOrganizationBoundary(sender)
            ? all
            : all.filter((id) => accessible.has(id));
        return buildListResponse(visible, visible.length, 0, 0);
    }

    public async modeList(
        sender: Caller
    ): Promise<ListResponse<{shellyID: string; mode: AutoUpdateMode}>> {
        const all = Object.entries(this.modes()).map(([shellyID, mode]) => ({
            shellyID,
            mode
        }));
        const accessible = await sender.filterAccessibleDevices(
            all.map((e) => e.shellyID)
        );
        const visible = this.identityAccess.canCrossOrganizationBoundary(sender)
            ? all
            : all.filter((e) => accessible.has(e.shellyID));
        return buildListResponse(visible, visible.length, 0, 0);
    }

    public setEnabled(shellyID: string, enabled: boolean): {success: boolean} {
        const nextModes = this.modes();
        nextModes[shellyID] = enabled ? this.defaultChannel() : 'off';
        this.persistModes(nextModes);
        this.logger.info(
            'Auto-update %s for device %s (mode: %s)',
            enabled ? 'enabled' : 'disabled',
            shellyID,
            nextModes[shellyID] || 'off'
        );
        return {success: true};
    }

    public async setEnabledBulk(
        sender: Caller,
        shellyIDs: readonly string[],
        enabled: boolean
    ): Promise<{updated: string[]; denied?: string[]}> {
        const {allowedIds, denied} = await this.splitByUpdateAuthority(
            sender,
            shellyIDs
        );

        const updated: string[] = [];
        const nextModes = this.modes();
        const targetMode = enabled ? this.defaultChannel() : 'off';

        for (const shellyID of allowedIds) {
            if (nextModes[shellyID] !== targetMode) {
                nextModes[shellyID] = targetMode;
                updated.push(shellyID);
            }
        }

        if (updated.length > 0) {
            this.persistModes(nextModes);
            this.logger.info(
                'Auto-update %s for devices: %s',
                enabled ? 'enabled' : 'disabled',
                updated.join(', ')
            );
        }

        return denied.length > 0 ? {updated, denied} : {updated};
    }

    public setMode(shellyID: string, mode: AutoUpdateMode): {success: boolean} {
        const nextModes = this.modes();
        nextModes[shellyID] = mode;
        this.persistModes(nextModes);
        this.logger.info('Auto-update mode set for %s: %s', shellyID, mode);
        return {success: true};
    }

    public async setModeBulk(
        sender: Caller,
        shellyIDs: readonly string[],
        mode: AutoUpdateMode
    ): Promise<{updated: string[]; denied?: string[]}> {
        const {allowedIds, denied} = await this.splitByUpdateAuthority(
            sender,
            shellyIDs
        );

        const nextModes = this.modes();
        const updated: string[] = [];
        for (const shellyID of allowedIds) {
            if (!shellyID || nextModes[shellyID] === mode) continue;
            nextModes[shellyID] = mode;
            updated.push(shellyID);
        }

        if (updated.length > 0) {
            this.persistModes(nextModes);
            this.logger.info(
                'Auto-update mode %s set for devices: %s',
                mode,
                updated.join(', ')
            );
        }

        return denied.length > 0 ? {updated, denied} : {updated};
    }

    public setDefaultChannel(channel: 'stable' | 'beta'): {success: boolean} {
        this.settings.read().autoUpdateChannel = channel;
        this.settings.save();
        this.logger.info(
            'Auto-update default channel set to %s for future legacy enables',
            channel
        );
        return {success: true};
    }

    public lastRun(): {timestamp: number | null} {
        return {
            timestamp: this.settings.read().lastAutoUpdateRun || null
        };
    }

    private persistModes(nextModes: Record<string, AutoUpdateMode>): void {
        const sanitized: Record<string, AutoUpdateMode> = {};
        for (const [shellyID, mode] of Object.entries(nextModes)) {
            if (!shellyID || mode === 'off') continue;
            if (mode === 'stable' || mode === 'beta') {
                sanitized[shellyID] = mode;
            }
        }

        const config = this.settings.read();
        config.autoUpdateModes = sanitized;
        config.autoUpdateDevices = Object.keys(sanitized);
        this.settings.save();
    }

    /** Asks the single-device update question per id and returns the refused ids, so a partial change never looks complete. */
    private async splitByUpdateAuthority(
        sender: Caller,
        shellyIDs: readonly string[]
    ): Promise<{allowedIds: string[]; denied: string[]}> {
        if (this.identityAccess.canCrossOrganizationBoundary(sender)) {
            return {allowedIds: [...shellyIDs], denied: []};
        }
        const decisions = await Promise.all(
            shellyIDs.map((id) =>
                this.permissions.canPerformCrudOperation({
                    sender,
                    component: 'devices',
                    operation: 'update',
                    itemId: id
                })
            )
        );
        const allowedIds: string[] = [];
        const denied: string[] = [];
        shellyIDs.forEach((id, i) => {
            (decisions[i] ? allowedIds : denied).push(id);
        });
        return {allowedIds, denied};
    }
}
