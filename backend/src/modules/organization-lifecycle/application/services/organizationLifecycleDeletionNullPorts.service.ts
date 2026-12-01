import {Injectable} from '@nestjs/common';
import {NullPortParts} from '@platform/redis/services/redisNullParts.service';

import type {OrganizationDeletionStreamsPort} from '@platform/redis/ports';

/** What OrganizationLifecycleDeletionNullPortsService offers its takers. */
interface OrganizationDeletionNullPortsContract
    extends Pick<
        OrganizationLifecycleDeletionNullPortsService,
        'nullOrganizationDeletionStreams'
    > {}

@Injectable()
export class OrganizationLifecycleDeletionNullPortsService
    implements OrganizationDeletionNullPortsContract
{
    private readonly organizationStreamFences = new Map<string, string>();
    readonly nullOrganizationDeletionStreams: OrganizationDeletionStreamsPort =
        {
            listReportFiles: async () => {
                return [];
            },
            listTemporaryFirmwareArtifacts: async () => {
                return [];
            },
            listUploadSessionIds: async () => {
                return [];
            },
            installFence: async ({organizationId, generation}) => {
                if (!organizationId || !generation)
                    throw new Error('organization_stream_invalid_fence');
                const existing =
                    this.organizationStreamFences.get(organizationId);
                if (existing && existing !== generation)
                    throw new Error(
                        'organization_stream_fence_generation_conflict'
                    );
                this.organizationStreamFences.set(organizationId, generation);
            },
            isFenced: async (organizationId) => {
                return this.organizationStreamFences.has(organizationId);
            },
            purge: async (scope) => {
                await this.nullOrganizationDeletionStreams.installFence(scope);
                return {verifiedAbsent: true};
            }
        };

    constructor(parts: NullPortParts) {
        parts.register({
            nullOrganizationDeletionStreams:
                this.nullOrganizationDeletionStreams
        });
    }
}
