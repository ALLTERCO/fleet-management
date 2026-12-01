import {isDeepStrictEqual} from 'node:util';

import {Injectable} from '@nestjs/common';

import {Registry} from '../../../../platform/rpc/services/Registry';
import RpcError from '../../../../platform/rpc/types/RpcError';
import {buildRpcRequest} from '../../../../platform/rpc/utils/builders';
import {ValidationError} from '../../../../platform/rpc/utils/validation';
import {getLogger} from '../../../../platform/shared/services/logging/logger';
import {IdentityAccessFacade} from '../../../identity-access/public/facade/identityAccess.facade';
import {configurationCommands} from './configurationValidation';

import type {Caller} from '../../../../platform/rpc/Caller';
import type {CrudOperation} from '../../../../types/api/permissions';

export type ConfigurationProfiles = Record<
    string,
    Record<string, Record<string, unknown>>
>;

interface ConfigurationSelection {
    profileKey?: string;
    configName?: string;
    expectedConfig?: Record<string, unknown>;
}

function isConfigRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validatedCommands(config: unknown) {
    try {
        return configurationCommands(config);
    } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
        throw RpcError.InvalidParams('Invalid configuration settings', [
            ...error.failures
        ]);
    }
}

function isInvalidParams(error: unknown): error is RpcError {
    return error instanceof RpcError && error.code === -32602;
}

function fieldErrorCodes(error: RpcError): string[] {
    return (error.data?.fieldErrors ?? []).map(
        ({field, code}) => `${field}:${code}`
    );
}

function exportProfile(
    profile: Record<string, unknown>,
    selection: ConfigurationSelection,
    nextRequestId: () => number
): Record<string, string[]> {
    const configs =
        selection.configName === undefined
            ? Object.entries(profile).filter(([key]) => key !== '__meta')
            : [[selection.configName, profile[selection.configName]] as const];
    const exported: Record<string, string[]> = Object.create(null);
    for (const [configName, config] of configs) {
        if (configName === '__meta' || !isConfigRecord(config))
            throw RpcError.InvalidParams('Configuration not found');
        if (
            selection.expectedConfig !== undefined &&
            !isDeepStrictEqual(config, selection.expectedConfig)
        ) {
            throw RpcError.Domain('ResourceConflict');
        }
        const commands = validatedCommands(config);
        exported[configName] = commands.map(({method, params}) =>
            JSON.stringify(buildRpcRequest(nextRequestId(), method, params))
        );
    }
    return exported;
}

/** What ConfigurationProfilesService offers its takers. */
export interface ConfigurationProfilesServiceContract
    extends Pick<
        ConfigurationProfilesService,
        | 'requireConfigurationProfileAccess'
        | 'filterReadableConfigurationProfiles'
        | 'readReadableConfigurationProfiles'
        | 'readConfigurationProfile'
        | 'listReadableConfigurationProfileKeys'
        | 'exportConfigurationProfilesRpc'
    > {}

@Injectable()
export class ConfigurationProfilesService
    implements ConfigurationProfilesServiceContract
{
    private readonly logger = getLogger('configurationProfiles');

    public constructor(
        private readonly registry: Registry,
        private readonly identityAccess: IdentityAccessFacade
    ) {}

    public requireConfigurationProfileAccess(
        sender: Caller,
        profileKey: string,
        operation: CrudOperation
    ): void {
        this.identityAccess.requireComponentPermission(
            sender,
            'configurations',
            operation,
            profileKey
        );
    }

    public filterReadableConfigurationProfiles(
        sender: Caller,
        profiles: ConfigurationProfiles
    ): ConfigurationProfiles {
        return Object.fromEntries(
            Object.entries(profiles).filter(([profileKey]) =>
                this.identityAccess.isComponentPermissionAllowed(
                    this.identityAccess.canPerformComponentOperation(
                        sender,
                        'configurations',
                        'read',
                        profileKey
                    )
                )
            )
        );
    }

    public async readReadableConfigurationProfiles(
        sender: Caller
    ): Promise<ConfigurationProfiles> {
        this.identityAccess.requireComponentPermission(
            sender,
            'configurations',
            'read'
        );
        const profiles = (await this.registry.getAll(
            'configs'
        )) as ConfigurationProfiles;
        return this.filterReadableConfigurationProfiles(sender, profiles);
    }

    public async readConfigurationProfile(
        sender: Caller,
        profileKey: string
    ): Promise<unknown> {
        this.requireConfigurationProfileAccess(sender, profileKey, 'read');
        return this.registry.getFromRegistry(
            'configs',
            profileKey,
            sender.getOrganizationId()
        );
    }

    public async listReadableConfigurationProfileKeys(
        sender: Caller
    ): Promise<string[]> {
        return Object.keys(
            await this.readReadableConfigurationProfiles(sender)
        );
    }

    public exportConfigurationProfilesRpc(
        profiles: ConfigurationProfiles,
        selection: ConfigurationSelection = {}
    ): Record<string, Record<string, string[]>> {
        if (
            selection.expectedConfig !== undefined &&
            (selection.profileKey === undefined ||
                selection.configName === undefined)
        ) {
            throw RpcError.InvalidParams(
                'Expected configuration requires a selected profile and configuration'
            );
        }
        if (
            selection.configName !== undefined &&
            selection.profileKey === undefined
        ) {
            throw RpcError.InvalidParams(
                'Configuration selection requires a profile key'
            );
        }
        const selected =
            selection.profileKey === undefined
                ? Object.entries(profiles)
                : [
                      [
                          selection.profileKey,
                          profiles[selection.profileKey]
                      ] as const
                  ];
        const result: Record<string, Record<string, string[]>> = Object.create(
            null
        );
        let requestId = 1000;
        for (const [profileKey, profile] of selected) {
            try {
                if (!isConfigRecord(profile))
                    throw RpcError.InvalidParams(
                        'Configuration profile not found'
                    );
                result[profileKey] = exportProfile(
                    profile,
                    selection,
                    () => requestId++
                );
            } catch (error) {
                // One bad stored profile must not hide the others; selecting it still returns the error.
                if (
                    selection.profileKey !== undefined ||
                    !isInvalidParams(error)
                )
                    throw error;
                this.logger.warn(
                    'configuration profile skipped from export profile=%s fields=%j',
                    profileKey,
                    fieldErrorCodes(error)
                );
            }
        }
        return result;
    }
}
