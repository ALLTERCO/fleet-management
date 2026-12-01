// A socket is authorized once, at upgrade, so ending a session or revoking a user must also close its sockets.

import {Injectable} from '@nestjs/common';

interface EditorTunnel {
    destroy(): void;
}

interface EditorTunnelOwner {
    userId: string;
    /** The editor session id the socket was opened with. */
    sessionId: string;
}

interface TrackedTunnel {
    sessionId: string;
    tunnel: EditorTunnel;
}

/** The open editor sockets of this instance, by user and session. */
@Injectable()
export class EditorTunnels {
    private readonly openTunnels = new Map<string, Set<TrackedTunnel>>();

    /** Remembers an open editor socket; call the returned function when it ends. */
    public trackEditorTunnel(
        owner: EditorTunnelOwner,
        tunnel: EditorTunnel
    ): () => void {
        const tracked: TrackedTunnel = {sessionId: owner.sessionId, tunnel};
        const tunnels =
            this.openTunnels.get(owner.userId) ?? new Set<TrackedTunnel>();
        tunnels.add(tracked);
        this.openTunnels.set(owner.userId, tunnels);
        return () => this.forgetEditorTunnel(owner.userId, tracked);
    }

    /** Closes every editor socket of the user on this instance. */
    public closeEditorTunnelsForUser(userId: string): number {
        const tunnels = [...(this.openTunnels.get(userId) ?? [])];
        this.openTunnels.delete(userId);
        for (const {tunnel} of tunnels) tunnel.destroy();
        return tunnels.length;
    }

    /** Closes the editor sockets opened with one session on this instance. */
    public closeEditorTunnelsForSession(sessionId: string): number {
        let closed = 0;
        for (const [userId, tunnels] of this.openTunnels) {
            for (const tracked of tunnels) {
                if (tracked.sessionId !== sessionId) continue;
                this.forgetEditorTunnel(userId, tracked);
                tracked.tunnel.destroy();
                closed += 1;
            }
        }
        return closed;
    }

    /** The session ids that still have an open editor socket here. */
    public openEditorTunnelSessions(): string[] {
        const ids = new Set<string>();
        for (const tunnels of this.openTunnels.values()) {
            for (const {sessionId} of tunnels) ids.add(sessionId);
        }
        return [...ids];
    }

    private forgetEditorTunnel(userId: string, tracked: TrackedTunnel): void {
        const tunnels = this.openTunnels.get(userId);
        tunnels?.delete(tracked);
        if (tunnels?.size === 0) this.openTunnels.delete(userId);
    }
}
