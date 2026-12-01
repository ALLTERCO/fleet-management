// The slot behind the module-owned Redis ports for the plain functions that install and purge them; RedisModule fills it when Nest builds the registry.
import type {RedisModulePorts} from '../redisModulePorts.service';

const slot: {ports?: RedisModulePorts} = {};

/** Holds the one registry of module-owned Redis ports; peek is undefined while Nest has not built it. */
export const RedisModulePortsSlot = {
    setPorts(ports: RedisModulePorts | undefined): void {
        slot.ports = ports;
    },
    peek(): RedisModulePorts | undefined {
        return slot.ports;
    }
};
