<template>
    <Modal :visible="visible" :persistent="phase === 'deploying'" :wide="phase !== 'review'" @close="emit('close')">
        <template #title>Deploy configuration</template>
        <template #default>
            <!-- Review phase -->
            <div v-if="phase === 'review'" class="cd">
                <div class="cd-summary flex flex-col">
                    <p class="cd-summary__name">{{ configName }}</p>
                    <p class="cd-summary__target">
                        {{ `${totalDevices} ${totalDevices === 1 ? 'device' : 'devices'} · ${groups.length} ${groups.length === 1 ? 'group' : 'groups'}` }}
                    </p>
                </div>

                <div v-if="groups.length" class="cd-groups" aria-label="Target groups">
                    <div v-for="group in groups" :key="group.id" class="cd-group">
                        <i class="fas fa-folder cd-group__icon" />
                        <span class="cd-group__name">{{ group.name }}</span>
                        <span class="cd-group__count">{{ group.deviceCount }} devices</span>
                    </div>
                </div>

                <div class="cd-settings">
                    <ConfigurationSettingsPreview :config="config" :catalog="catalog" />
                </div>
            </div>

            <!-- Deploying phase -->
            <div v-else-if="phase === 'deploying'" class="cd cd-deploying">
                <Spinner size="md" />
                <span class="cd-deploying__text">Deploying to {{ totalDevices }} devices… ({{ completedCount }}/{{ totalDevices }})</span>
                <div class="cd-progress">
                    <div class="cd-progress__bar" :style="{width: progressPercent + '%'}" />
                </div>
            </div>

            <!-- Results phase -->
            <div v-else class="cd">
                <div class="cd-results-summary">
                    <span class="cd-results-stat cd-results-stat--ok"><i class="fas fa-check" /> {{ okCount }} OK</span>
                    <span v-if="pendingCount > 0" class="cd-results-stat">{{ pendingCount }} Pending</span>
                    <span v-if="failCount > 0" class="cd-results-stat cd-results-stat--fail"><i class="fas fa-xmark" /> {{ failCount }} Failed</span>
                </div>
                <div class="cd-results">
                    <div v-for="[deviceId, status] in Object.entries(results)" :key="deviceId" class="cd-result" :class="{'cd-result--fail': status.state !== 'ok'}">
                        <i :class="status.state === 'ok' ? 'fas fa-check-circle cd-ok' : 'fas fa-times-circle cd-fail'" />
                        <span class="cd-result__id">{{ deviceId }}</span>
                        <div class="cd-result__feedback">
                            <span class="cd-result__status">{{ status.state === 'ok' ? 'Verified' : status.state === 'pending' ? 'Readback pending' : 'Failed' }}</span>
                            <span v-if="status.detail" class="cd-result__detail">{{ status.detail }}</span>
                            <span v-if="status.errorCode !== undefined" class="cd-result__detail">RPC error <span class="cd-result__error-code">{{ status.errorCode }}</span></span>
                            <span v-if="status.restartRequired">Restart required</span>
                        </div>
                    </div>
                </div>
            </div>
        </template>
        <template #footer>
            <ModalFooter>
                <template #secondary>
                    <Button v-if="phase === 'review'" type="blue-hollow" @click="emit('close')">Cancel</Button>
                    <Button v-if="phase === 'results' && (failCount > 0 || pendingCount > 0)" type="blue-hollow" @click="retryFailed">Retry / check ({{ failCount + pendingCount }})</Button>
                </template>
                <template #primary>
                    <Button v-if="phase === 'review'" type="green" @click="startDeploy">Deploy to {{ totalDevices }} devices</Button>
                    <Button v-if="phase === 'results'" type="blue-hollow" @click="emit('close')">Close</Button>
                </template>
            </ModalFooter>
        </template>
    </Modal>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, ref, toRaw, watch} from 'vue';

import Button from '@/components/core/Button.vue';
import ModalFooter from '@/components/core/ModalFooter.vue';
import Spinner from '@/components/core/Spinner.vue';
import ConfigurationSettingsPreview from '@/components/pages/configurations/ConfigurationSettingsPreview.vue';
import {CONFIG_DEPLOY_CONCURRENCY} from '@/constants';
import {actionableError, rpcErrorInfo} from '@/helpers/rpcError';
import {
    fetchActionVariables,
    substituteVariablesSync
} from '@/helpers/substituteVariables';
import {useDevicesStore} from '@/stores/devices';
import {createStaleGuard} from '@/stores/staleGuard';
import {runPool} from '@/tools/asyncPool';

import Modal from './Modal.vue';

import type {ConfigurationCatalogComponent} from '@api/device';

const props = defineProps<{
    visible: boolean;
    profileKey: string;
    configName: string;
    config: Record<string, unknown>;
    catalog?: readonly ConfigurationCatalogComponent[];
    groups: Array<{
        id: number;
        name: string;
        deviceCount: number;
        devices: string[];
    }>;
}>();

const emit = defineEmits<{close: []}>();
const devicesStore = useDevicesStore();

const phase = ref<'review' | 'deploying' | 'results'>('review');
interface DeploymentResult {
    state: 'ok' | 'error' | 'pending';
    detail?: string;
    restartRequired?: boolean;
    errorCode?: number;
}
interface ConfigurationCommand {
    method: string;
    params: {id?: number; config: Record<string, unknown>};
}
const results = ref<Record<string, DeploymentResult>>({});
const completedCount = ref(0);
interface DeploymentSelection {
    readonly profileKey: string;
    readonly configName: string;
    readonly expectedConfig: Record<string, unknown>;
}
interface DeploymentRun {
    readonly token: number;
    readonly targets: readonly string[];
    readonly commands: readonly ConfigurationCommand[];
}
const runGuard = createStaleGuard();
let completedRun: DeploymentRun | null = null;
function currentRun(token: number): boolean {
    return props.visible && !runGuard.isStale(token);
}

const totalDevices = computed(
    () => new Set(props.groups.flatMap((g) => g.devices)).size
);
const allDevices = computed(() => [
    ...new Set(props.groups.flatMap((g) => g.devices))
]);
const okCount = computed(
    () => Object.values(results.value).filter((s) => s.state === 'ok').length
);
const failCount = computed(
    () => Object.values(results.value).filter((s) => s.state === 'error').length
);
const pendingCount = computed(
    () =>
        Object.values(results.value).filter(
            (result) => result.state === 'pending'
        ).length
);
const progressPercent = computed(() =>
    totalDevices.value
        ? Math.round((completedCount.value / totalDevices.value) * 100)
        : 0
);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseCommand(command: unknown): ConfigurationCommand {
    if (
        !isRecord(command) ||
        typeof command.method !== 'string' ||
        !command.method.endsWith('.SetConfig') ||
        !isRecord(command.params) ||
        !isRecord(command.params.config)
    ) {
        throw new Error('Invalid configuration export');
    }
    const id = command.params.id;
    if (
        id !== undefined &&
        (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0)
    )
        throw new Error('Invalid configuration component id');
    return {
        method: command.method,
        params: {
            config: command.params.config,
            ...(id === undefined ? {} : {id})
        }
    };
}

function matchesConfig(expected: unknown, actual: unknown): boolean {
    if (Array.isArray(expected))
        return (
            Array.isArray(actual) &&
            actual.length === expected.length &&
            expected.every((value, index) =>
                matchesConfig(value, actual[index])
            )
        );
    if (isRecord(expected))
        return (
            isRecord(actual) &&
            Object.entries(expected).every(([key, value]) =>
                matchesConfig(value, actual[key])
            )
        );
    return Object.is(expected, actual);
}

async function readConfig(
    shellyID: string,
    command: ConfigurationCommand
): Promise<unknown> {
    return devicesStore.callDevice({
        shellyID,
        method: command.method.replace(/\.SetConfig$/, '.GetConfig'),
        params: command.params.id === undefined ? {} : {id: command.params.id}
    });
}

async function verifyDevice(
    run: DeploymentRun,
    shellyID: string,
    restartRequired = false
): Promise<DeploymentResult> {
    try {
        for (const command of run.commands) {
            if (!currentRun(run.token)) return {state: 'pending'};
            const actual = await readConfig(shellyID, command);
            if (!matchesConfig(command.params.config, actual))
                return {
                    state: 'pending',
                    restartRequired,
                    detail: 'The device has not confirmed the requested values. Hidden credentials and default resets cannot be read back.'
                };
        }
        return {state: 'ok', restartRequired};
    } catch (error) {
        return {
            state: 'pending',
            restartRequired,
            errorCode: rpcErrorInfo(error)?.code,
            detail: actionableError(
                error,
                'Wake or reconnect the device to confirm saved settings.'
            )
        };
    }
}

async function deployToDevice(run: DeploymentRun, shellyID: string): Promise<DeploymentResult> {
    let acknowledged = 0;
    let restartRequired = false;
    try {
        for (const command of run.commands) {
            if (!currentRun(run.token)) return {state: 'pending'};
            await readConfig(shellyID, command);
        }
        for (const command of run.commands) {
            if (!currentRun(run.token)) return {state: 'pending'};
            const response = await devicesStore.callDevice({
                shellyID,
                method: command.method,
                params: command.params
            });
            if (isRecord(response) && response.restart_required === true)
                restartRequired = true;
            acknowledged++;
        }
    } catch (error) {
        return {
            state: 'error',
            restartRequired,
            errorCode: rpcErrorInfo(error)?.code,
            detail: actionableError(
                error,
                `${acknowledged}/${run.commands.length} acknowledged. Check component support and wake sleeping devices before retrying.`
            )
        };
    }
    return verifyDevice(run, shellyID, restartRequired);
}

async function loadCommands(selection: DeploymentSelection): Promise<readonly ConfigurationCommand[]> {
    const setup = await devicesStore.getSetup({
        mode: 'rpc',
        ...selection
    });
    const exported = setup[selection.profileKey]?.[selection.configName];
    if (!Array.isArray(exported) || !exported.length)
        throw new Error('Empty configuration export');
    const vars = await fetchActionVariables();
    return exported.map((serialized) =>
        parseCommand(substituteVariablesSync(JSON.parse(serialized), vars))
    );
}

async function startDeploy() {
    if (phase.value === 'deploying' || !props.visible) return;
    const token = runGuard.bump();
    const targets = [...allDevices.value];
    const selection: DeploymentSelection = {
        profileKey: props.profileKey,
        configName: props.configName,
        expectedConfig: structuredClone(toRaw(props.config))
    };
    phase.value = 'deploying';
    results.value = {};
    completedRun = null;
    completedCount.value = 0;
    let commands: readonly ConfigurationCommand[];
    try {
        commands = await loadCommands(selection);
    } catch (error) {
        if (!currentRun(token)) return;
        const detail =
            rpcErrorInfo(error)?.code === 1003
                ? 'The saved profile changed. Reopen it and review the current settings.'
                : actionableError(error, 'Profile could not be exported. Check component names and explicit instance IDs.');
        for (const shellyID of targets) results.value[shellyID] = {state: 'error', detail};
        phase.value = 'results';
        return;
    }
    if (!currentRun(token)) return;
    const run: DeploymentRun = {token, targets, commands};
    await runPool(targets, CONFIG_DEPLOY_CONCURRENCY, async (shellyID) => {
        if (!currentRun(token)) return;
        const result = await deployToDevice(run, shellyID);
        if (!currentRun(token)) return;
        results.value[shellyID] = result;
        completedCount.value++;
    });
    if (!currentRun(token)) return;
    completedRun = run;
    phase.value = 'results';
}

async function retryFailed() {
    if (phase.value === 'deploying' || !props.visible) return;
    if (!completedRun) {
        await startDeploy();
        return;
    }
    const run: DeploymentRun = {...completedRun, token: runGuard.bump()};
    const retry = Object.entries(results.value).filter(([, result]) => result.state !== 'ok');
    phase.value = 'deploying';
    completedCount.value = run.targets.length - retry.length;
    await runPool(retry, CONFIG_DEPLOY_CONCURRENCY, async ([shellyID, previous]) => {
        if (!currentRun(run.token)) return;
        const result = previous.state === 'pending'
            ? await verifyDevice(run, shellyID, previous.restartRequired)
            : await deployToDevice(run, shellyID);
        if (!currentRun(run.token)) return;
        results.value[shellyID] = result;
        completedCount.value++;
    });
    if (!currentRun(run.token)) return;
    completedRun = run;
    phase.value = 'results';
}

function invalidateRun() {
    runGuard.bump();
    completedRun = null;
    phase.value = 'review';
    results.value = {};
    completedCount.value = 0;
}

watch(
    () => [props.visible, props.profileKey, props.configName, props.config, props.groups],
    invalidateRun,
    {deep: true, flush: 'sync'}
);
onBeforeUnmount(invalidateRun);
</script>

<style scoped>
.cd { display: flex; flex-direction: column; gap: var(--gap-sm); }

.cd-summary { gap: var(--gap-2xs); margin-bottom: var(--gap-md); }
.cd-summary__name { font-size: var(--type-body); font-weight: var(--font-semibold); color: var(--color-text-primary); overflow-wrap: anywhere; }
.cd-summary__target { font-size: var(--type-body); color: var(--color-text-secondary); overflow-wrap: anywhere; }

/* Groups list */
.cd-groups { display: flex; flex-direction: column; gap: var(--gap-xs); }
.cd-group {
    display: flex; align-items: center; gap: var(--gap-xs);
    padding: var(--gap-xs) 0;
}
.cd-group__icon { color: var(--color-text-tertiary); }
.cd-group__name { flex: 1; font-size: var(--type-body); font-weight: 600; color: var(--color-text-primary); }
.cd-group__count { font-size: var(--type-body); color: var(--color-text-secondary); }

/* Deploying */
.cd-deploying { align-items: center; justify-content: center; padding: var(--gap-lg); }
.cd-deploying__text { font-size: var(--type-body); color: var(--color-text-secondary); }
.cd-progress { width: 100%; height: var(--gap-xs); border-radius: var(--radius-full); background: var(--color-surface-3); overflow: hidden; }
.cd-progress__bar { height: 100%; background: var(--color-primary); border-radius: var(--radius-full); transition: width 0.3s; }

/* Results */
.cd-results-summary { display: flex; gap: var(--gap-sm); }
.cd-results-stat { font-size: var(--type-body); font-weight: 700; display: flex; align-items: center; gap: var(--gap-xs); }
.cd-results-stat--ok { color: var(--color-status-on); }
.cd-results-stat--fail { color: var(--color-status-off); }
.cd-results { display: flex; flex-direction: column; gap: var(--gap-xs); max-height: 300px; overflow-y: auto; }
.cd-result__feedback { display: flex; flex-direction: column; gap: var(--gap-xs); min-width: 0; }
.cd-result__detail { font-size: var(--type-caption); color: var(--color-text-secondary); }
.cd-result { display: flex; align-items: center; gap: var(--gap-xs); padding: var(--gap-xs) var(--gap-sm); border-radius: var(--radius-sm); }
.cd-result--fail { background: color-mix(in srgb, var(--color-status-off) 6%, transparent); }
.cd-result__id { flex: 1; font-size: var(--type-body); font-family: var(--font-mono); color: var(--color-text-primary); }
.cd-result__status { font-size: var(--type-body); font-weight: 600; }
.cd-ok { color: var(--color-status-on); }
.cd-fail { color: var(--color-status-off); }

</style>
