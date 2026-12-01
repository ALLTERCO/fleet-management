import {Injectable} from '@nestjs/common';

import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {ClientConnections} from '../../../../../platform/web/services/ws/webClientConnections.service';
import {senderFromUser} from '../../../../../platform/web/utils/webSenderFromRequest.util';
import {
    canPerformComponentOperation,
    isComponentPermissionAllowed
} from '../../utils/authz/evaluator';

import type {WebSocket} from 'ws';
import type {Caller} from '../../../../../platform/rpc/Caller';
import type {user_t} from '../../../../../platform/rpc/types';

// Injectable so the fail-closed path is testable without a live sender.
export interface CanExecuteDeps {
    resolveSender: (user: user_t) => Promise<Caller>;
}

const defaultDeps: CanExecuteDeps = {resolveSender: senderFromUser};

/** What DevicePermissions offers its takers. */
export interface DevicePermissionsContract
    extends Pick<DevicePermissions, 'canExecuteOnDevice'> {}

@Injectable()
export class DevicePermissions implements DevicePermissionsContract {
    private readonly logger = getLogger('device-permissions');

    constructor(private readonly connections: ClientConnections) {}

    // V2-only. No admin fast-path — the class-of-user shortcut skipped the
    // resolver's org-boundary check and let tenant admins reach cross-tenant
    // devices via WS direct relay. A check that errors denies (fail closed): a
    // permission check must answer true/false, never throw into a void-fired relay.
    async canExecuteOnDevice(
        user: user_t,
        shellyID: string,
        socket?: WebSocket,
        deps: CanExecuteDeps = defaultDeps
    ): Promise<boolean> {
        try {
            const ctx = socket ? this.connections.forSocket(socket) : undefined;
            const sender = ctx ? ctx.sender : await deps.resolveSender(user);
            return isComponentPermissionAllowed(
                canPerformComponentOperation(
                    sender,
                    'devices',
                    'execute',
                    shellyID
                )
            );
        } catch (err) {
            this.logger.error(
                'permission check failed for %s, denying',
                shellyID,
                {
                    err
                }
            );
            return false;
        }
    }
}
