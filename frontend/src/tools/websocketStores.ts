import {getActivePinia} from 'pinia';

import {useAlertsStore} from '@/stores/alerts';
import {useAuthStore} from '@/stores/auth';
import {useCertificatesStore} from '@/stores/certificates';
import {useChannelsStore} from '@/stores/channels';
import {useLogStore} from '@/stores/console';
import {useCredentialsStore} from '@/stores/credentials';
import {useDestinationsStore} from '@/stores/destinations';
import {useDevicesStore} from '@/stores/devices';
import {useEntityStore} from '@/stores/entities';
import {useGroupsStore} from '@/stores/groups';
import {useJobsStore} from '@/stores/jobs';
import {useLocationsStore} from '@/stores/locations';
import {useNotificationsStore} from '@/stores/notifications';
import {useOrganizationStore} from '@/stores/organization';
import {usePersonasStore} from '@/stores/personas';
import {useTagsStore} from '@/stores/tags';
import {useToastStore} from '@/stores/toast';
import {useUserGroupsStore} from '@/stores/userGroups';
import {useUsersStore} from '@/stores/users';

import type {
    ConnectStores,
    LivenessStores,
    OnConnectStores,
    ResyncStores
} from './websocketStorePort';

export function getConnectStores(): ConnectStores {
    const pinia = getActivePinia();
    if (!pinia) {
        return {pinia: undefined};
    }
    return {
        pinia,
        devicesStore: useDevicesStore(pinia),
        entitiesStore: useEntityStore(pinia),
        logStore: useLogStore(pinia)
    };
}

export function getResyncStores(): ResyncStores {
    const pinia = getActivePinia();
    if (!pinia) {
        return {pinia: undefined};
    }
    return {
        pinia,
        authStore: useAuthStore(pinia),
        devicesStore: useDevicesStore(pinia),
        jobsStore: useJobsStore(pinia),
        alertsStore: useAlertsStore(pinia),
        notificationsStore: useNotificationsStore(pinia)
    };
}

export function getOnConnectStores(): OnConnectStores {
    const pinia = getActivePinia();
    if (!pinia) {
        return {pinia: undefined};
    }
    return {
        pinia,
        entityStore: useEntityStore(pinia),
        devicesStore: useDevicesStore(pinia),
        groupsStore: useGroupsStore(pinia),
        locationsStore: useLocationsStore(pinia),
        tagsStore: useTagsStore(pinia)
    };
}

export function getLivenessStores(): LivenessStores {
    const pinia = getActivePinia();
    if (!pinia) {
        return {pinia: undefined};
    }
    return {
        pinia,
        groupsStore: useGroupsStore(pinia),
        tagsStore: useTagsStore(pinia),
        channelsStore: useChannelsStore(pinia),
        toastStore: useToastStore(pinia),
        alertsStore: useAlertsStore(pinia),
        certificatesStore: useCertificatesStore(pinia),
        credentialsStore: useCredentialsStore(pinia),
        destinationsStore: useDestinationsStore(pinia),
        organizationStore: useOrganizationStore(pinia),
        personasStore: usePersonasStore(pinia),
        userGroupsStore: useUserGroupsStore(pinia),
        usersStore: useUsersStore(pinia)
    };
}
