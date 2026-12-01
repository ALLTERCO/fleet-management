import {rpcErrorMessage} from '@/helpers/rpcError';
import {
    fetchActionVariables,
    substituteVariablesSync
} from '@/helpers/substituteVariables';
import {sendRPC} from '@/tools/websocket';

import type {action_t} from '@/types';

async function runActionForDst(
    dst: string,
    method: string,
    params: any,
    actionId?: string
) {
    try {
        const payload = await sendRPC('FLEET_MANAGER', 'Device.Call', {
            shellyID: dst,
            method,
            params: params ?? {},
            ...(actionId ? {actionId} : {})
        });

        return {[dst]: payload};
    } catch (error: any) {
        if (error === undefined) {
            return {[dst]: {code: -1, message: 'RPC timeout'}};
        }
        if (typeof error === 'object' && 'code' in error) {
            return {[dst]: error};
        }
        return {
            [dst]: {
                code: -32700,
                message: rpcErrorMessage(error)
            }
        };
    }
}

export async function runAction(action: action_t) {
    const rawSteps = action.actions || [];

    // Fetch variables once, substitute all steps synchronously
    const vars = await fetchActionVariables();
    const steps = rawSteps.map((step) => substituteVariablesSync(step, vars));

    const promises: Promise<any>[] = [];
    for (const step of steps) {
        const {dst, method, params} = step as {
            dst: string | string[];
            method: string;
            params?: any;
        };

        const targets = Array.isArray(dst) ? dst : dst ? [dst] : [];
        for (const d of targets) {
            promises.push(runActionForDst(d, method, params, action.id));
        }
    }

    const settled = await Promise.allSettled(promises);
    const results: Record<string, any> = {};
    for (const res of settled) {
        const value = 'value' in res ? res.value : res.reason;
        const key = Object.keys(value)[0]!;
        const payload = value[key];
        payload.__promiseStatus = res.status;
        results[key] = payload;
    }
    return results;
}
