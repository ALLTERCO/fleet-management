/** Security: all endpoints need a Bearer token and execute permission on the device; X-Frame-Options SAMEORIGIN. */

import * as http from 'node:http';

import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {IdentityAccessWebGuards} from '@modules/identity-access/public/guards/identityAccess.web.guards';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config';
import {deviceGuiConfig} from '@platform/config/services/configDeviceGui.service';
import {deviceGuiSessions} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';
import {httpRouteLimit} from '@platform/web/services/webRateLimit.service';
import {deviceErrorToWireString} from '@platform/web/utils/webClassifyDeviceError.util';
import {isPrivateDeviceIp} from '@platform/web/utils/webIpValidation.util';
import {paramStr} from '@platform/web/utils/webParams.util';
import {isSecureRequest} from '@platform/web/utils/webSecureCookie.util';
import express from 'express';

import {
    createDeviceGuiSessionId,
    DEVICE_GUI_COOKIE,
    deviceGuiCookieValue
} from '../../../utils/integrationsDeviceGuiSession.util';
import {
    buildDeviceHealth,
    buildNetworkQuality,
    buildTransportHealth,
    probeAdvanced,
    probeRpcSanity,
    SNAPSHOT_MAX_BYTES
} from '../../../utils/integrationsDeviceProxy.util';
import {DeviceGuiAttestation} from '../deviceGuiAttestation';
import {DeviceGuiDiagnostics} from '../deviceGuiDiagnostics';
import {DeviceGuiOrigin} from '../deviceGuiOrigin';
import {
    DeviceGuiLaunchError,
    DeviceGuiSession,
    deviceGuiCookieOptions
} from '../deviceGuiSession';

import type {DeviceGuiOutcome} from '../../../types/integrationsDeviceGui.types';
import type {RegistryDevice} from '../../../types/integrationsDeviceProxy.types';

/** The signed-in caller and device a GUI session launch is for. */
interface DeviceGuiLaunchCaller {
    deviceId: number;
    user: NonNullable<express.Request['user']>;
    token: NonNullable<express.Request['token']>;
}

/** A created GUI session launch, before the cookie is set. */
type DeviceGuiLaunch = Awaited<
    ReturnType<DeviceGuiSession['createDeviceGuiLaunch']>
>;

type DeviceRequest = express.Request & {device?: RegistryDevice | null};

// Routes behind validateDeviceAccess(): the device is set.
type DeviceRequiredRequest = express.Request & {device: RegistryDevice};

const SNAPSHOT_IMAGE_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/bmp'
]);

// HTML or SVG from a device could run script as Fleet, so only raster passes.
export function snapshotContentType(header: string | undefined): string | null {
    if (header === undefined) return 'image/jpeg';
    const mediaType = header.split(';')[0].trim().toLowerCase();
    return SNAPSHOT_IMAGE_TYPES.has(mediaType) ? mediaType : null;
}

// The device picks the reply, so only a sandboxed raster image goes out from Fleet.
export function relaySnapshotReply(
    dev: http.IncomingMessage,
    res: express.Response
): Promise<void> {
    return new Promise((resolve) => {
        if (dev.statusCode === 401) {
            dev.resume();
            res.status(502).json({
                error: 'Camera requires HTTP auth; snapshot proxy unavailable'
            });
            resolve();
            return;
        }
        if (dev.statusCode !== 200) {
            dev.resume();
            res.status(502).json({
                error: `Camera snapshot unavailable (device HTTP ${dev.statusCode})`
            });
            resolve();
            return;
        }
        const contentType = snapshotContentType(dev.headers['content-type']);
        if (Number(dev.headers['content-length']) > SNAPSHOT_MAX_BYTES) {
            dev.resume();
            res.status(502).json({error: 'Camera snapshot is too large'});
            resolve();
            return;
        }
        if (!contentType) {
            dev.resume();
            res.status(502).json({
                error: 'Camera snapshot is not an image'
            });
            resolve();
            return;
        }
        res.setHeader('Content-Type', contentType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader(
            'Content-Security-Policy',
            "sandbox; default-src 'none'; frame-ancestors 'self'"
        );
        res.setHeader('Cache-Control', 'no-store');
        let relayed = 0;
        dev.on('data', (chunk: Buffer) => {
            relayed += chunk.length;
            if (relayed <= SNAPSHOT_MAX_BYTES) return;
            dev.destroy();
            res.destroy();
            resolve();
        });
        dev.pipe(res);
        dev.on('end', () => resolve());
    });
}

/** The device proxy router that WebRoutes mounts. */
interface DeviceProxyRouterSource {
    readonly router: express.Router;
}

/** Device info, camera, diagnostics and GUI session routes; WebRoutes mounts the router under /api/device-proxy. */
@Injectable()
export class DeviceProxyRoutes implements DeviceProxyRouterSource {
    public readonly router: express.Router;
    private readonly logger = getLogger('device-proxy');

    public constructor(
        private readonly deviceGuiOrigin: DeviceGuiOrigin,
        private readonly diagnostics: DeviceGuiDiagnostics,
        private readonly attestation: DeviceGuiAttestation,
        private readonly session: DeviceGuiSession,
        private readonly guards: IdentityAccessWebGuards,
        private readonly devicesRegistry: DevicesRegistryFacade
    ) {
        const router = express.Router();
        this.registerDeviceGuiRoutes(router);
        this.registerProxyInfoRoute(router);
        this.registerCameraSnapshotRoute(router);
        this.registerCameraStreamerStopRoute(router);
        this.registerDiagnosticsRoute(router);
        this.router = router;
    }

    private registerDeviceGuiRoutes(router: express.Router): void {
        router.get(
            '/devices/:deviceId/info',
            httpRouteLimit({
                name: 'device-gui-info',
                capacityPerMin: tuning.http.rateLimitDeviceProxyPerMin
            }),
            this.guards.isLoggedIn,
            async (req, res) => {
                const deviceId = DeviceProxyRoutes.deviceIdParam(req);
                if (!deviceId) {
                    res.status(400).json({error: 'Invalid device id'});
                    return;
                }
                try {
                    res.json(
                        await this.session.getDeviceGuiDirectInfo({
                            deviceId,
                            user: req.user!
                        })
                    );
                } catch (error) {
                    this.sendDeviceGuiLaunchError(res, error);
                }
            }
        );

        router.post(
            '/devices/:deviceId/gui-session',
            httpRouteLimit({
                name: 'device-gui-session',
                capacityPerMin: tuning.http.rateLimitDeviceProxyPerMin
            }),
            this.guards.isLoggedIn,
            async (req, res) => {
                const startedAt = performance.now();
                const caller = this.deviceGuiLaunchCaller(req, res, startedAt);
                if (!caller) return;
                await this.launchDeviceGuiSession(req, res, caller, startedAt);
            }
        );
    }

    private sendDeviceGuiLaunchError(
        res: express.Response,
        error: unknown,
        context?: {deviceId?: number; startedAt?: number; sessionId?: string}
    ): void {
        if (!(error instanceof DeviceGuiLaunchError)) {
            this.diagnostics.recordDeviceGuiEvent({
                stage: 'launch',
                outcome: 'internal_error',
                level: 'error',
                sessionId: context?.sessionId,
                deviceId: context?.deviceId,
                durationMs:
                    context?.startedAt === undefined
                        ? undefined
                        : performance.now() - context.startedAt,
                error
            });
            res.status(500).json({error: 'Device GUI request failed'});
            return;
        }
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'launch',
            outcome: DeviceProxyRoutes.launchErrorOutcome(error),
            level: 'warn',
            sessionId: context?.sessionId,
            deviceId: context?.deviceId,
            durationMs:
                context?.startedAt === undefined
                    ? undefined
                    : performance.now() - context.startedAt,
            error
        });
        if (error.code === 'access_denied') {
            res.status(403).json({error: 'Access denied to this device'});
        } else if (error.code === 'not_found') {
            res.status(404).json({error: error.message});
        } else if (error.code === 'not_configured') {
            res.status(409).json({error: error.message});
        } else {
            res.status(502).json({error: error.message});
        }
    }

    private rejectDeviceGuiLaunch(
        res: express.Response,
        startedAt: number,
        outcome: DeviceGuiOutcome,
        status: number,
        error: string
    ): null {
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'launch',
            outcome,
            level: 'warn',
            durationMs: performance.now() - startedAt
        });
        res.status(status).json({error});
        return null;
    }

    /** Checks a GUI session launch request; answers and returns null when it is refused. */
    private deviceGuiLaunchCaller(
        req: express.Request,
        res: express.Response,
        startedAt: number
    ): DeviceGuiLaunchCaller | null {
        if (
            !req.token ||
            !req.user ||
            req.user === identityAccess.unauthorizedUser()
        ) {
            return this.rejectDeviceGuiLaunch(
                res,
                startedAt,
                'auth_required',
                401,
                'Authentication required'
            );
        }
        if (!deviceGuiConfig.enabled) {
            return this.rejectDeviceGuiLaunch(
                res,
                startedAt,
                'disabled',
                409,
                'Device GUI proxy is not configured'
            );
        }
        if (!isSecureRequest(req)) {
            return this.rejectDeviceGuiLaunch(
                res,
                startedAt,
                'https_required',
                409,
                'Device GUI proxy requires HTTPS'
            );
        }
        const deviceId = DeviceProxyRoutes.deviceIdParam(req);
        if (!deviceId) {
            return this.rejectDeviceGuiLaunch(
                res,
                startedAt,
                'invalid_device_id',
                400,
                'Invalid device id'
            );
        }
        return {deviceId, user: req.user, token: req.token};
    }

    private async revokeReplacedDeviceGuiSession(
        replacedSessionId: string,
        deviceId: number
    ): Promise<void> {
        this.deviceGuiOrigin.closeDeviceGuiSessionConnections(
            replacedSessionId
        );
        await deviceGuiSessions.publishRevoked(replacedSessionId);
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'session',
            outcome: 'replaced',
            level: 'info',
            sessionId: replacedSessionId,
            deviceId
        });
    }

    private async launchDeviceGuiSession(
        req: express.Request,
        res: express.Response,
        caller: DeviceGuiLaunchCaller,
        startedAt: number
    ): Promise<void> {
        const {deviceId} = caller;
        const sessionId = createDeviceGuiSessionId();
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'launch',
            outcome: 'requested',
            level: 'debug',
            sessionId,
            deviceId
        });
        try {
            const launch = await this.session.createDeviceGuiLaunch({
                deviceId,
                user: caller.user,
                token: caller.token,
                currentCookie: deviceGuiCookieValue(req.headers.cookie),
                sessionId
            });
            if (launch.replacedSessionId) {
                await this.revokeReplacedDeviceGuiSession(
                    launch.replacedSessionId,
                    deviceId
                );
            }
            this.sendDeviceGuiLaunch(res, launch, {
                deviceId,
                startedAt,
                sessionId
            });
        } catch (error) {
            this.sendDeviceGuiLaunchError(res, error, {
                deviceId,
                startedAt,
                sessionId
            });
        }
    }

    /** Sets the GUI session cookie, records the launch and answers with the launch details. */
    private sendDeviceGuiLaunch(
        res: express.Response,
        launch: DeviceGuiLaunch,
        context: {deviceId: number; startedAt: number; sessionId: string}
    ): void {
        const {deviceId, startedAt, sessionId} = context;
        res.cookie(DEVICE_GUI_COOKIE, launch.cookie, deviceGuiCookieOptions());
        res.setHeader('Cache-Control', 'no-store');
        this.diagnostics.recordDeviceGuiEvent({
            stage: 'launch',
            outcome: 'success',
            level: 'info',
            sessionId,
            deviceId,
            durationMs: performance.now() - startedAt
        });
        const {
            cookie: _cookie,
            replacedSessionId: _replaced,
            ...response
        } = launch;
        res.json(response);
    }

    /** Validates auth and device permission; 404 if missing unless requireDevice is false (then device = null). */
    private validateDeviceAccess(options?: {requireDevice?: boolean}) {
        const requireDevice = options?.requireDevice ?? true;

        return async (
            req: express.Request,
            res: express.Response,
            next: express.NextFunction
        ) => {
            const shellyID = paramStr(req.params.shellyID);

            // Check authentication
            if (
                !req.token ||
                !req.user ||
                req.user === identityAccess.unauthorizedUser()
            ) {
                this.logger.warn(
                    'Unauthorized access attempt to device proxy for %s',
                    shellyID
                );
                res.status(401).json({error: 'Authentication required'});
                return;
            }

            // Check if user has permission to execute on this device
            if (!(await this.guards.canExecuteOnDevice(req.user, shellyID))) {
                this.logger.warn(
                    'User %s denied access to device %s',
                    req.user.username,
                    shellyID
                );
                res.status(403).json({error: 'Access denied to this device'});
                return;
            }

            // Check if device exists
            const device = this.devicesRegistry.getDevice(shellyID);
            if (!device && requireDevice) {
                this.logger.warn('Device not found: %s', shellyID);
                res.status(404).json({error: 'Device not found'});
                return;
            }

            // Store device in request for downstream handlers (may be null)
            (req as DeviceRequest).device = device || null;

            // Set security headers to prevent framing on other origins
            res.setHeader('X-Frame-Options', 'SAMEORIGIN');
            res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");

            next();
        };
    }

    /** The browser opens the device GUI directly over LAN (http://<deviceIp>/); this returns the info for the modal. */
    private registerProxyInfoRoute(router: express.Router): void {
        router.get(
            '/:shellyID/info',
            httpRouteLimit({
                name: 'device-proxy-info',
                capacityPerMin: tuning.http.rateLimitDeviceProxyPerMin
            }),
            this.validateDeviceAccess(),
            async (req, res) => {
                const shellyID = paramStr(req.params.shellyID);
                const device = (req as DeviceRequiredRequest).device;

                // Get device IP from status
                const status = device.status;
                const deviceIp = status?.wifi?.sta_ip || status?.eth?.ip;
                const fwVersion = device.info?.ver || '';

                this.logger.info(
                    'Device proxy info: %s, ip=%s, online=%s, fw=%s',
                    shellyID,
                    deviceIp,
                    device.online,
                    fwVersion
                );

                // Direct LAN access only, no RPC bridge proxy: it saturated the RPC queue and disconnected devices.
                res.json({
                    shellyID,
                    deviceIp: deviceIp || null,
                    online: device.online,
                    guiUrl: deviceIp ? `http://${deviceIp}/` : null,
                    fwVersion
                });
            }
        );
    }

    /** Live JPEG from the device's own endpoint (Camera.CaptureImage gives a media_id, not bytes); LAN only. */
    private registerCameraSnapshotRoute(router: express.Router): void {
        router.get(
            '/:shellyID/camera/:componentId/snapshot',
            httpRouteLimit({
                name: 'device-proxy-camera-snapshot',
                capacityPerMin: tuning.http.rateLimitDeviceProxyPerMin
            }),
            this.validateDeviceAccess(),
            async (req, res) => {
                const componentId = paramStr(req.params.componentId);
                if (!/^\d+$/.test(componentId)) {
                    res.status(400).json({
                        error: 'Invalid camera component id'
                    });
                    return;
                }
                const device = (req as DeviceRequiredRequest).device;
                const deviceIp =
                    device.status?.wifi?.sta_ip || device.status?.eth?.ip;
                if (!deviceIp || !isPrivateDeviceIp(deviceIp)) {
                    // LAN-reachable devices only: a device-reported public IP would aim FM anywhere (SSRF).
                    res.status(502).json({
                        error: 'Camera snapshot requires a LAN-reachable device'
                    });
                    return;
                }
                const attestation = await this.attestation.attestDeviceGuiIp(
                    paramStr(req.params.shellyID),
                    [deviceIp]
                );
                if (!attestation.targetIp) {
                    res.status(502).json({
                        error: 'Camera device identity could not be verified'
                    });
                    return;
                }
                await DeviceProxyRoutes.streamDeviceSnapshot(
                    attestation.targetIp,
                    componentId,
                    res
                );
            }
        );
    }

    /** Relays Streamer.StopStream on page unload, when an in-page WS RPC cannot be sent; body { session_id }. */
    private registerCameraStreamerStopRoute(router: express.Router): void {
        router.post(
            '/:shellyID/camera/streamer/stop',
            express.json(),
            httpRouteLimit({
                name: 'device-proxy-camera-streamer-stop',
                capacityPerMin: tuning.http.rateLimitDeviceProxyPerMin
            }),
            this.validateDeviceAccess(),
            async (req, res) => {
                const sessionId =
                    typeof req.body?.session_id === 'string'
                        ? req.body.session_id
                        : '';
                if (!/^[\w-]{1,64}$/.test(sessionId)) {
                    res.status(400).json({
                        error: 'Missing or invalid session_id'
                    });
                    return;
                }
                const device = DeviceProxyRoutes.getFreshDevice(
                    paramStr(req.params.shellyID),
                    this.devicesRegistry
                );
                if (!device) {
                    res.status(404).json({error: 'Device not found'});
                    return;
                }
                try {
                    await device.sendRPC('Streamer.StopStream', {
                        session_id: sessionId
                    });
                    res.status(204).end();
                } catch (err) {
                    res.status(502).json({
                        error: `StopStream failed: ${deviceErrorToWireString(err)}`
                    });
                }
            }
        );
    }

    /** Five sections; `advanced` (ListMethods) is opt-in via ?advanced=true. */
    private registerDiagnosticsRoute(router: express.Router): void {
        router.get(
            '/:shellyID/gui-debug',
            httpRouteLimit({
                name: 'device-proxy-gui-debug',
                capacityPerMin: tuning.http.rateLimitDeviceProxyPerMin
            }),
            this.validateDeviceAccess({requireDevice: false}),
            (req, res) => this.handleDiagnostics(req, res)
        );
    }

    private async handleDiagnostics(
        req: express.Request,
        res: express.Response
    ): Promise<void> {
        const shellyID = paramStr(req.params.shellyID);
        const device =
            DeviceProxyRoutes.getFreshDevice(shellyID, this.devicesRegistry) ||
            (req as DeviceRequest).device ||
            null;

        if (!device) {
            this.logger.info(
                'Diagnostics for %s: device not in collector',
                shellyID
            );
            res.json(
                DeviceProxyRoutes.buildDeviceNotFoundReport(shellyID, req)
            );
            return;
        }

        const deviceIp = device.status?.wifi?.sta_ip || device.status?.eth?.ip;
        const report = await DeviceProxyRoutes.buildDeviceDiagnosticsReport(
            shellyID,
            device,
            deviceIp,
            req
        );

        this.logger.info(
            'Diagnostics for %s: online=%s, ip=%s',
            shellyID,
            device.online,
            deviceIp
        );
        res.json(report);
    }

    private static deviceIdParam(req: express.Request): number | null {
        const deviceId = Number(paramStr(req.params.deviceId));
        return Number.isSafeInteger(deviceId) && deviceId > 0 ? deviceId : null;
    }

    private static launchErrorOutcome(
        error: DeviceGuiLaunchError
    ): DeviceGuiOutcome {
        if (error.code === 'not_configured') return 'disabled';
        if (error.code === 'not_found') return 'device_not_found';
        if (error.code === 'access_denied') return 'access_denied';
        if (error.code === 'no_private_ip') return 'no_private_ip';
        return error.outcome ?? 'identity_mismatch';
    }

    private static getFreshDevice(
        shellyID: string,
        devicesRegistry: DevicesRegistryFacade
    ) {
        return devicesRegistry.getDevice(shellyID);
    }

    /** Needs a shared network and device HTTP auth off (FM holds no device credentials); SSRF-guard the IP first. */
    private static streamDeviceSnapshot(
        deviceIp: string,
        componentId: string,
        res: express.Response
    ): Promise<void> {
        const timeoutMs = tuning.device.cameraSnapshotTimeoutMs;
        return new Promise((resolve) => {
            const upstream = http.request(
                {
                    hostname: deviceIp,
                    port: 80,
                    path: `/camera/${componentId}/snapshot`,
                    method: 'GET',
                    timeout: timeoutMs
                },
                (dev) => {
                    void relaySnapshotReply(dev, res).then(resolve);
                }
            );
            upstream.on('timeout', () => {
                upstream.destroy();
                if (!res.headersSent) {
                    res.status(504).json({error: 'Camera snapshot timed out'});
                }
                resolve();
            });
            upstream.on('error', (err) => {
                upstream.destroy();
                if (!res.headersSent) {
                    res.status(502).json({
                        error: `Camera snapshot failed: ${deviceErrorToWireString(err)}`
                    });
                }
                resolve();
            });
            upstream.end();
        });
    }

    /** Returns elapsed ms, or a classified error on the wire as "<code>" or "<code> — <safe-detail>". */
    private static probeDeviceHttp(
        deviceIp: string
    ): Promise<{reachable: boolean; elapsed: number; error?: string}> {
        const start = Date.now();
        const timeoutMs = tuning.device.probeTimeoutMs;
        return new Promise((resolve) => {
            const req = http.request(
                {
                    hostname: deviceIp,
                    port: 80,
                    path: '/',
                    method: 'HEAD',
                    timeout: timeoutMs
                },
                (res) => {
                    // Consume response to free socket
                    res.resume();
                    resolve({reachable: true, elapsed: Date.now() - start});
                }
            );
            req.on('timeout', () => {
                req.destroy();
                resolve({
                    reachable: false,
                    elapsed: Date.now() - start,
                    error: `timeout — ${Math.round(timeoutMs / 1000)}s`
                });
            });
            req.on('error', (err) => {
                req.destroy();
                resolve({
                    reachable: false,
                    elapsed: Date.now() - start,
                    error: deviceErrorToWireString(err)
                });
            });
            req.end();
        });
    }

    private static buildGuiContext(req: express.Request) {
        return {
            fmProtocol: req.protocol,
            fmHost: req.headers.host || null
        };
    }

    private static async buildFmReachability(
        deviceIp: string
    ): Promise<Record<string, unknown>> {
        if (!isPrivateDeviceIp(deviceIp)) {
            // The IP is device-reported: probing beyond the LAN would aim FM anywhere (SSRF).
            return {
                reachable: false,
                skipped: true,
                reason: `Device IP ${deviceIp} is not a probeable LAN address`
            };
        }
        return DeviceProxyRoutes.probeDeviceHttp(deviceIp);
    }

    private static buildDeviceNotFoundReport(
        shellyID: string,
        req: express.Request
    ): Record<string, unknown> {
        return {
            shellyID,
            deviceIp: null,
            timestamp: new Date().toISOString(),
            deviceNotFound: true,
            fmReachability: null,
            deviceHealth: null,
            transportHealth: {
                online: false,
                presence: null,
                transport: null,
                pendingRpcs: 0,
                lastReportTs: null,
                lastReportAge: null,
                rpcCheck: null
            },
            networkQuality: null,
            guiContext: {
                fmProtocol: req.protocol,
                fmHost: req.headers.host || null
            },
            advanced: null
        };
    }

    /** The five-section diagnostics report for a device found in the collector. */
    private static async buildDeviceDiagnosticsReport(
        shellyID: string,
        device: RegistryDevice,
        deviceIp: string | undefined,
        req: express.Request
    ): Promise<Record<string, unknown>> {
        const lastReportTs: number | null =
            device.toJSON().meta?.lastReportTs || null;

        const transportHealth = buildTransportHealth(device, lastReportTs);
        const report: Record<string, unknown> = {
            shellyID,
            deviceIp: deviceIp || null,
            timestamp: new Date().toISOString(),
            fmReachability: null as Record<string, unknown> | null,
            deviceHealth: buildDeviceHealth(device),
            transportHealth,
            networkQuality: buildNetworkQuality(device),
            guiContext: DeviceProxyRoutes.buildGuiContext(req),
            advanced: null as Record<string, unknown> | null
        };

        if (deviceIp) {
            report.fmReachability =
                await DeviceProxyRoutes.buildFmReachability(deviceIp);
        }

        if (device.online && device.transport) {
            transportHealth.rpcCheck = await probeRpcSanity(device);
        }

        if (
            req.query.advanced === 'true' &&
            device.online &&
            device.transport
        ) {
            report.advanced = await probeAdvanced(device);
        }
        return report;
    }
}
