import {Injectable} from '@nestjs/common';
import {DiscoveryService} from '@nestjs/core';

import {
    RPC_CONTROLLER,
    type RpcControllerOptions
} from '../utils/rpcCoreController.util';
import {Commander} from './Commander';
import {RpcCoreHostFactory} from './rpcCoreHostFactory.service';
import {RpcPipeline} from './rpcPipeline';

import type {RpcCoreHostController} from '../controllers/rpcCoreHost.controller';
import type {RpcControllerRegistry} from '../types/rpcCoreHosts.types';

/** Finds every `@RpcController` provider and registers it with Commander. */
@Injectable()
export class RpcCoreDiscovery implements RpcControllerRegistry {
    public constructor(
        private readonly discovery: DiscoveryService,
        private readonly hostFactory: RpcCoreHostFactory,
        private readonly commander: Commander,
        private readonly pipeline: RpcPipeline
    ) {}

    // Built on the first ask: a host loads and applies its stored config, so it is built once.
    private built: RpcCoreHostController[] | undefined;

    /** One host per controller provider, in discovery order; a repeated namespace throws. */
    public hosts(): RpcCoreHostController[] {
        this.built ??= this.buildHosts();
        return [...this.built];
    }

    private buildHosts(): RpcCoreHostController[] {
        const hosts: RpcCoreHostController[] = [];
        const seen = new Set<object>();
        for (const wrapper of this.discovery.getProviders()) {
            const {instance} = wrapper;
            if (typeof instance !== 'object' || instance === null) continue;
            // The instance's class, so a provider given as a value is found too.
            const options: RpcControllerOptions | undefined =
                Reflect.getMetadata(RPC_CONTROLLER, instance.constructor);
            if (!options || seen.has(instance)) continue;
            seen.add(instance);
            if (hosts.some((host) => host.name === options.name)) {
                throw new Error(
                    `two RPC controllers declare the namespace ${options.name}`
                );
            }
            hosts.push(this.hostFactory.create(instance, options));
        }
        return hosts;
    }

    /**
     * Registers what hosts() finds, through the Nest pipeline; call after the rpc ports are bound.
     * `later` names namespaces to leave out, for the app to register at their own place in the order.
     */
    public registerAll(later: readonly string[] = []): void {
        for (const host of this.hosts()) {
            if (later.includes(host.name)) continue;
            this.commander.registerController(host, this.pipeline);
        }
    }

    /** Registers the one namespace; a namespace no controller declares throws. */
    public registerNamed(namespace: string): void {
        const host = this.hosts().find((found) => found.name === namespace);
        if (!host) throw new Error(`no RPC controller declares ${namespace}`);
        this.commander.registerController(host, this.pipeline);
    }
}
