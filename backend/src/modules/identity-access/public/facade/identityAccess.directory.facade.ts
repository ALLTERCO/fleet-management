// Stateless forwarding facade: identity directory, tenant gates, assignment grants and token helpers other modules call. Every method forwards to the existing function unchanged.
import {Injectable} from '@nestjs/common';

import * as topology from '../../application/services/identity/DeploymentTopology';
import * as authShape from '../../application/services/user/authShape';

@Injectable()
export class IdentityAccessDirectoryFacade {
    /** Forwards to getDeploymentTopology. */
    public getDeploymentTopology(
        ...args: Parameters<typeof topology.getDeploymentTopology>
    ): ReturnType<typeof topology.getDeploymentTopology> {
        return topology.getDeploymentTopology(...args);
    }

    /** Forwards to attachEffectiveShape. */
    public attachEffectiveShape(
        ...args: Parameters<typeof authShape.attachEffectiveShape>
    ): ReturnType<typeof authShape.attachEffectiveShape> {
        return authShape.attachEffectiveShape(...args);
    }
}
