<template>
    <div class="flex flex-col gap-3">
        <p data-testid="routine-rule">{{ ruleText }}</p>

        <Alert v-if="routine.keysError" type="danger" data-testid="routine-error">
            {{ routine.keysError }}
        </Alert>
        <p v-else-if="routine.keysLoaded && !rows.length" data-testid="routine-empty">
            There are no AI keys or sign-ins you can manage here.
        </p>

        <ul v-if="rows.length" class="flex flex-col gap-2" aria-label="AI keys">
            <li
                v-for="row in rows"
                :key="row.keyId"
                class="flex flex-col gap-2"
                data-testid="routine-row"
            >
                <strong>{{ row.name }}</strong>
                <template v-if="statusOf(row)">
                    <div class="flex items-center gap-2 flex-wrap">
                        <Switch
                            v-if="statusOf(row)!.canEnable || statusOf(row)!.blocked || (statusOf(row)!.enabled && statusOf(row)!.canDisable)"
                            :model-value="statusOf(row)!.enabled"
                            :label="`Routine mode for ${row.name}`"
                            :disabled="statusOf(row)!.blocked"
                            :busy="routine.busyKeyId === row.keyId"
                            data-testid="routine-switch"
                            @update:model-value="toggle(row, $event)"
                        />
                        <span>Routine mode</span>
                        <input
                            v-if="statusOf(row)!.canEnable && !statusOf(row)!.enabled"
                            class="form-input"
                            type="number"
                            min="1"
                            :max="statusOf(row)!.maxMinutes"
                            :value="minutesFor(row)"
                            :aria-label="`Minutes for ${row.name}`"
                            data-testid="routine-minutes"
                            @input="setMinutes(row, $event)"
                        />
                        <span v-if="statusOf(row)!.canEnable && !statusOf(row)!.enabled">
                            minutes
                        </span>
                        <span
                            v-if="statusOf(row)!.blocked"
                            class="badge badge-danger"
                            data-testid="routine-blocked"
                        >
                            Blocked by an admin
                        </span>
                        <Button
                            v-if="statusOf(row)!.canBlock"
                            type="blue-hollow"
                            size="sm"
                            :disabled="routine.busyKeyId === row.keyId"
                            data-testid="routine-block"
                            @click="
                                routine.change(
                                    row.keyId,
                                    statusOf(row)!.blocked ? 'unblock' : 'block'
                                )
                            "
                        >
                            {{ statusOf(row)!.blocked ? 'Unblock' : 'Block' }}
                        </Button>
                    </div>
                    <p v-if="statusOf(row)!.enabled && statusOf(row)!.expiresAt" data-testid="routine-until">
                        On until {{ formatTime(statusOf(row)!.expiresAt!) }}
                    </p>
                    <p v-if="statusOf(row)!.enabled" data-testid="routine-declines">
                        {{ statusOf(row)!.declines }} of
                        {{ statusOf(row)!.maxDeclines }} declined
                    </p>
                    <p v-if="statusOf(row)!.blocked" data-testid="routine-blocked-note">
                        An admin blocked routine mode for this key. The owner
                        cannot switch it on until it is unblocked.
                    </p>
                </template>
                <p v-if="routine.statusErrors[row.keyId]" data-testid="routine-row-error">
                    {{ routine.statusErrors[row.keyId] }}
                </p>
            </li>
        </ul>
    </div>
</template>

<script setup lang="ts">
import {computed, onMounted, ref} from 'vue';

import Alert from '@/components/core/Alert.vue';
import Button from '@/components/core/Button.vue';
import Switch from '@/components/core/Switch.vue';
import {MCP_OAUTH_CLIENTS} from '@/constants';
import {formatTime} from '@/helpers/format';
import {useAuthStore} from '@/stores/auth';
import {
    type McpRoutineModeStatus,
    oauthKeyId,
    useMcpRoutineModeStore
} from '@/stores/mcpRoutineMode';

interface Row {
    keyId: string;
    name: string;
}

const routine = useMcpRoutineModeStore();
const auth = useAuthStore();

// Sign-in key ids embed the user id; who may do what comes only from the server flags.
const me = computed(() => auth.currentUserId);

const allRows = computed<Row[]>(() => {
    const signIns: Row[] = [];
    if (me.value) {
        for (const [level, clientId] of Object.entries(MCP_OAUTH_CLIENTS)) {
            if (!clientId) continue;
            signIns.push({
                keyId: oauthKeyId(clientId, me.value),
                name: `Your browser sign-in (${level})`
            });
        }
    }
    const keyRows = routine.keys.map((key) => ({
        keyId: key.tokenId,
        name: key.purpose || 'AI key'
    }));
    return [...signIns, ...keyRows];
});

// A key shows once its status loaded and the server lets this person do something with it.
const rows = computed<Row[]>(() =>
    allRows.value.filter((row) => {
        const status = routine.statuses[row.keyId];
        return (
            !!status &&
            (status.enabled ||
                status.blocked ||
                status.canEnable ||
                status.canDisable ||
                status.canBlock)
        );
    })
);

// Every key shares the same limits, so the first loaded status words the rule.
const firstStatus = computed(() => Object.values(routine.statuses)[0]);
const ruleText = computed(() => {
    const declines = firstStatus.value?.maxDeclines;
    const stop = declines ? `after ${declines} declines` : 'after a few declines';
    return `The AI may switch lights, plugs and covers on or off, set brightness, color and cover position (up to 10 devices at a time), and rename or re-order names, labels, tags and dashboards, without asking. Old names and orders are not kept. A cover may be told to move for a set number of seconds. It never sets a timer that switches a device back later, and never changes device settings, scripts, schedules, firmware, credentials, permissions, group membership or automations. It stops at the time above or ${stop}.`;
});

const draftMinutes = ref<Record<string, number>>({});

function statusOf(row: Row): McpRoutineModeStatus | undefined {
    return routine.statuses[row.keyId];
}

function minutesFor(row: Row): number {
    return draftMinutes.value[row.keyId] ?? statusOf(row)?.maxMinutes ?? 1;
}

function setMinutes(row: Row, event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    draftMinutes.value = {...draftMinutes.value, [row.keyId]: value};
}

function toggle(row: Row, on: boolean): void {
    const status = statusOf(row);
    if (!status) return;
    if (!on) {
        void routine.change(row.keyId, 'disable');
        return;
    }
    const max = status.maxMinutes;
    const wanted = Math.round(minutesFor(row));
    const minutes = Number.isFinite(wanted) ? Math.min(max, Math.max(1, wanted)) : max;
    void routine.change(row.keyId, 'enable', minutes);
}

onMounted(async () => {
    await routine.fetchKeys();
    await Promise.all(allRows.value.map((row) => routine.fetchStatus(row.keyId)));
});
</script>
