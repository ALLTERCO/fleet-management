import fs from 'node:fs';
import path from 'node:path';

import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {configRc, DEV_MODE, runtimeMetadata, tuning} from '@platform/config';
import {getComponents} from '@platform/rpc/services/Commander';

import {getOrganizationProfile} from './organizationModel';
import {readyRuntimeBootstrap} from './ports/runtimeBootstrap.slot';

import type {FleetRole} from '@contracts/authzCatalog';
import type {SystemBootstrapResponse} from '@contracts/system';
import type {Caller} from '@platform/rpc/Caller';

/** What RuntimeBootstrap offers its takers. */
interface RuntimeBootstrapContract
    extends Pick<RuntimeBootstrap, 'buildSystemBootstrap'> {}

@Injectable()
export class RuntimeBootstrap implements RuntimeBootstrapContract {
    private static readonly BACKEND_PACKAGE_JSON = path.join(
        process.cwd(),
        'package.json'
    );

    private backendVersionCache: string | null = null;

    private readBackendVersion(): string {
        if (this.backendVersionCache) return this.backendVersionCache;
        try {
            const raw = fs.readFileSync(
                RuntimeBootstrap.BACKEND_PACKAGE_JSON,
                'utf8'
            );
            const parsed = JSON.parse(raw) as {version?: unknown};
            this.backendVersionCache =
                typeof parsed.version === 'string' ? parsed.version : '0.0.0';
        } catch {
            this.backendVersionCache = '0.0.0';
        }
        return this.backendVersionCache;
    }

    private collectComponentFlags(): Record<string, boolean> {
        return Object.fromEntries(
            Array.from(getComponents().keys())
                .sort()
                .map((name) => [name, true])
        );
    }

    async buildSystemBootstrap(
        sender: Caller
    ): Promise<SystemBootstrapResponse> {
        const organizationId = sender.getOrganizationId();
        const organization = organizationId
            ? await getOrganizationProfile(organizationId)
            : null;

        return {
            version: 1,
            organization,
            user: {
                username: sender.getUser()?.username ?? null,
                roles: sender.getRoles() as readonly FleetRole[],
                group: sender.getGroup(),
                canWrite: sender.canWrite(),
                isAdmin: identityAccess.reportsTenantAdmin(sender),
                isViewer: sender.isViewer(),
                effectiveShape: sender.getEffectiveShape()
            },
            runtime: {
                backendVersion: this.readBackendVersion(),
                apiContractVersion: runtimeMetadata.apiContractVersion,
                authMode: DEV_MODE ? 'dev' : 'zitadel',
                deploymentMode: runtimeMetadata.deploymentMode,
                safeMode: runtimeMetadata.safeMode,
                frontendArtifact: {
                    id: runtimeMetadata.frontendArtifactId,
                    version: runtimeMetadata.frontendArtifactVersion,
                    uiContractVersion: runtimeMetadata.uiContractVersion
                },
                addons: {
                    grafana: Boolean(configRc.graphs?.grafana?.endpoint),
                    nodeRed: tuning.nodeRed.enabled
                }
            },
            features: {
                components: this.collectComponentFlags()
            }
        };
    }
}

export function buildSystemBootstrap(
    ...args: Parameters<RuntimeBootstrap['buildSystemBootstrap']>
): ReturnType<RuntimeBootstrap['buildSystemBootstrap']> {
    return readyRuntimeBootstrap().buildSystemBootstrap(...args);
}
