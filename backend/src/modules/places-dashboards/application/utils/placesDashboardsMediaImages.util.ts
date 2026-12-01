import type {Caller} from '@platform/rpc/Caller';

export function mediaAssetUserFromSender(sender: Caller) {
    return {
        organizationId: sender.getOrganizationId(),
        group: sender.getGroup(),
        roles: sender.getRoles()
    };
}
