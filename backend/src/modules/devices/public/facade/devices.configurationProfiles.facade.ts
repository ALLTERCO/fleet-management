// devices' configuration profiles topic facade: the profile reads and access
// check other modules use. One-line forwards to the profiles service.

import {Injectable} from '@nestjs/common';

import {ConfigurationProfilesService} from '../../application/services/configurationProfiles';

import type {Caller} from '../../../../platform/rpc/Caller';
import type {CrudOperation} from '../../../../types/api/permissions';
import type {ConfigurationProfiles} from '../../application/services/configurationProfiles';

@Injectable()
export class DevicesConfigurationProfilesFacade {
    constructor(
        private readonly configurationProfiles: ConfigurationProfilesService
    ) {}

    /** Keys of the configuration profiles the sender may read. */
    public listReadableConfigurationProfileKeys(
        sender: Caller
    ): Promise<string[]> {
        return this.configurationProfiles.listReadableConfigurationProfileKeys(
            sender
        );
    }

    /** One configuration profile by key, after the sender's read check. */
    public readConfigurationProfile(
        sender: Caller,
        profileKey: string
    ): Promise<unknown> {
        return this.configurationProfiles.readConfigurationProfile(
            sender,
            profileKey
        );
    }

    /** Every configuration profile the sender may read. */
    public readReadableConfigurationProfiles(
        sender: Caller
    ): Promise<ConfigurationProfiles> {
        return this.configurationProfiles.readReadableConfigurationProfiles(
            sender
        );
    }

    /** Throws when the sender may not run the operation on the profile. */
    public requireConfigurationProfileAccess(
        sender: Caller,
        profileKey: string,
        operation: CrudOperation
    ): void {
        this.configurationProfiles.requireConfigurationProfileAccess(
            sender,
            profileKey,
            operation
        );
    }
}
