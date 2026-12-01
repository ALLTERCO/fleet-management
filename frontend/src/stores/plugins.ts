import {defineStore} from 'pinia';
import {ref} from 'vue';

import {formatRpcError} from '@/helpers/domainErrors';
import {sendRPC} from '@/tools/websocket';

export const usePluginsStore = defineStore('pluginActions', () => {
    const uploading = ref(false);
    const uploadError = ref('');

    async function upload(data: string): Promise<boolean> {
        if (uploading.value) return false;
        uploading.value = true;
        uploadError.value = '';
        try {
            await sendRPC('FLEET_MANAGER', 'Plugin.Upload', {data});
            return true;
        } catch (error) {
            uploadError.value = formatRpcError(
                error,
                'Could not upload the plugin. Try again.'
            );
            return false;
        } finally {
            uploading.value = false;
        }
    }

    async function remove(name: string): Promise<void> {
        await sendRPC('FLEET_MANAGER', 'Plugin.Remove', {name});
    }

    return {uploading, uploadError, upload, remove};
});
