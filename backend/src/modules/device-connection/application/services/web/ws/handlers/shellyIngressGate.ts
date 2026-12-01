import {randomUUID, X509Certificate} from 'node:crypto';

import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {organizationDeletionStreams} from '@platform/redis/services/redisServices.service';
import {isSaasMode} from '@platform/shared/saasMode';
import {
    escapeUnsafeText,
    isSafeDeviceId
} from '@platform/shared/utils/escapeUnsafeText';
import {
    certificateHeadersTrusted,
    clientAddress,
    observedTransport,
    proxyPeerTrusted
} from '@platform/web/services/webProxyTrust.service';

import {CONN_METRIC} from '../../../../types/deviceConnectionMetrics.types';
import {
    enforcementBehavior,
    fingerprintFromPem,
    firstHeaderValue,
    normalizeFingerprint,
    normalizePemHeader,
    payloadTooLarge
} from '../../../../utils/deviceConnectionShellyIngressGate.util';
import {hashRemoteAddress} from '../../../../utils/deviceConnectionShellyIngressRecorder.util';
import {deploymentTransportRejectionReason} from '../../../../utils/deviceConnectionTransportPolicy.util';
import {rejectionSeverityFor} from '../../../../utils/deviceIngress/rejectionReasons';
import {riskForIngress} from '../../../../utils/deviceIngress/riskPolicy';
import {logDeviceIngressAudit} from '../../../deviceIngress/audit';
import {ConnectionRegistry} from '../../../deviceIngress/connectionRegistry';
import {IngressTrace} from '../../../deviceIngress/ingressTrace';
import {
    recordConnectionMetric,
    recordHandshakeDuration,
    recordProvisioningSessionMetric,
    recordRejectionMetric
} from '../../../deviceIngress/metrics';
import {hashIngressToken} from '../../../deviceIngress/tokenHash';
import {
    buildIngressSafeDetail,
    statusFromSafeDetail
} from '../../../deviceIngress/waitingRoomSafeDetail';

import type {IncomingMessage} from 'node:http';
import type {TLSSocket} from 'node:tls';
import type {
    DeviceIngressRejectionReason,
    DeviceIngressRiskLevel,
    DeviceIngressTransport
} from '@contracts/deviceIngress';
import type {WaitingAuthMethod} from '@platform/redis/ports';
import type {ShellyIngressGateInput} from '../../../../types/deviceConnectionShellyIngressGate.types';
import type {
    HandshakeEvaluation,
    TrustedConnectionContext,
    WaitingRoomCandidate
} from '../../../../types/deviceIngress/deviceConnectionHandshake.types';
import type {
    ShellyIngressGateCallerDeps,
    ShellyIngressGateConfig,
    ShellyIngressGateDeps
} from '../../../../types/web/ws/handlers/deviceConnectionShellyIngressGate.types';
import type {ConnectionReservation} from '../../../../types/web/ws/handlers/deviceConnectionShellyIngressLimits.types';

type ShellyIngressGateDecision =
    // credentialProven: a valid token or certificate was presented, nothing enforced.
    | {action: 'record_only'; credentialProven?: boolean}
    | {
          action: 'trusted';
          context: TrustedConnectionContext;
          connectionId: string;
      }
    | {
          action: 'waiting_room';
          organizationId: string | null;
          observedTransport: DeviceIngressTransport;
          authMethod: WaitingAuthMethod;
          status: Record<string, unknown>;
      }
    | {action: 'rejected'; reasonCode: DeviceIngressRejectionReason};

// Live device-org map of the devices module; only this file reaches that module
export function deviceOrgBindingDeps(
    devicesEvents: DevicesEventsFacade
): Pick<
    ShellyIngressGateDeps,
    'approvedDeviceOrg' | 'publishDeviceOrgBinding'
> {
    return {
        approvedDeviceOrg: (...args) => devicesEvents.getDeviceOrg(...args),
        publishDeviceOrgBinding: (...args) =>
            devicesEvents.publishDeviceOrgBinding(...args)
    };
}

// record_only admits all, but a verified credential marks the session proven
async function legacyDecision(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps,
    owner: string | undefined
): Promise<ShellyIngressGateDecision> {
    const context = config.enabled
        ? await verifiedCredentialContext(input, config, deps)
        : null;
    const organizationId =
        context?.organizationId ?? owner ?? config.defaultOrganizationId;
    if (
        organizationId &&
        (await organizationDeletionStreams.isFenced(organizationId))
    )
        return {action: 'rejected', reasonCode: 'identity_disabled'};
    if (!context) return {action: 'record_only'};
    // A credential proves only the ids its own org owns; a foreign owner's id is contested.
    if (owner !== undefined && owner !== context.organizationId) {
        await reportContestedId(input, context, config, deps);
        return {action: 'record_only'};
    }
    if (isSaasMode()) {
        const early = await unseenOrContestedId(input, context, config, deps);
        if (early) return early;
    } else if (context.orgWide && owner === undefined) {
        deps.recorder.incrementApplicationEvent(
            'device_org_token_would_redirect_total'
        );
    }
    return {action: 'record_only', credentialProven: true};
}

// Looks a presented credential up without any enrollment side effect.
async function verifiedCredentialContext(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<TrustedConnectionContext | null> {
    const token = tokenFromRequest(input.request);
    const fingerprint = certificateFingerprintFromRequest(
        input.request,
        config
    );
    if (!token && !fingerprint) return null;
    try {
        const known = token
            ? await deps.findTokenCredential({
                  tokenHash: hashIngressToken(token)
              })
            : await deps.findCertificateCredential({
                  fingerprint: fingerprint ?? ''
              });
        if (!known) return null;
        const result = await evaluateHandshakeForRequest(input, config, deps);
        return result.result === 'accepted' ? result.context : null;
    } catch {
        return null;
    }
}

// The process map answers first; a miss may only mean another process bound the id.
async function ownerOf(
    id: string,
    deps: ShellyIngressGateDeps
): Promise<string | undefined> {
    return (
        deps.approvedDeviceOrg(id) ??
        (deps.deviceOwner ? await deps.deviceOwner(id) : undefined)
    );
}

async function refuseMalformedId(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<ShellyIngressGateDecision> {
    deps.recorder.incrementApplicationEvent('device_ingress_bad_id');
    if (!enforcementBehavior(config).useLegacyPath) {
        // The audit keeps a short escaped copy of what the device sent.
        const shown = escapeUnsafeText(input.reportedExternalId.slice(0, 128));
        await recordRejected(
            {...input, reportedExternalId: shown},
            'malformed_handshake',
            config,
            deps
        );
    }
    return {action: 'rejected', reasonCode: 'malformed_handshake'};
}

// Credential-less admission: socket-unique identity key, only address and org caps apply
interface RecognizedAdmissionInput {
    request: IncomingMessage;
    reportedExternalId: string;
    organizationId: string;
    closeConnection: (reason: string) => void;
}

type RecognizedAdmission =
    | {reason: DeviceIngressRejectionReason; connectionId: null}
    | {reason: null; connectionId: string};

async function evaluateHandshakeForRequest(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<HandshakeEvaluation> {
    return deps.evaluateHandshake(
        {
            reportedExternalId: input.reportedExternalId,
            // Per-source fallback id so id-less devices do not share one 'unknown' key
            fallbackExternalId: `unknown:${remoteAddressHash(input.request, config) ?? 'noip'}`,
            observedTransport: transportOf(input, config),
            token: tokenFromRequest(input.request),
            certificateFingerprint: certificateFingerprintFromRequest(
                input.request,
                config
            ),
            certificatePem: certificatePemFromRequest(input.request, config),
            waitingRoomEnabled: config.waitingRoomEnabled,
            deploymentPolicy: {allowPlainWs: config.allowPlainWs},
            safeDetail: safeDetail(input, config),
            grandfatherKnownDevices:
                enforcementBehavior(config).grandfatherKnownDevices
        },
        {
            findTokenCredential: (lookup) => deps.findTokenCredential(lookup),
            findCertificateCredential: (lookup) =>
                deps.findCertificateCredential(lookup),
            certificateChainsToFmCa: (lookup) =>
                deps.certificateChainsToFmCa(lookup.certificatePem),
            certificateSubject: (lookup) =>
                deps.certificateSubject(lookup.certificatePem),
            deviceInScope: (lookup) => deps.deviceInScope(lookup),
            consumeEnrollmentTokenForWaitingRoom: (lookup) =>
                deps.consumeEnrollmentTokenForWaitingRoom(lookup),
            findEnrollmentTokenOrg: (lookup) =>
                deps.findEnrollmentTokenOrg(lookup),
            findEnrollmentBoundIdentity: (lookup) =>
                deps.findEnrollmentBoundIdentity(lookup),
            isPendingInWaitingRoom: (lookup) =>
                deps.isPendingInWaitingRoom(lookup),
            approvedDeviceOrg: (id) => deps.approvedDeviceOrg(id),
            storedDevice: (id) => deps.storedDevice(id)
        }
    );
}

async function handleHandshakeResult(
    input: ShellyIngressGateInput,
    result: HandshakeEvaluation,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<ShellyIngressGateDecision> {
    if (result.result === 'accepted') {
        if (
            await organizationDeletionStreams.isFenced(
                result.context.organizationId
            )
        )
            return {action: 'rejected', reasonCode: 'identity_disabled'};
        const early = await unseenOrContestedId(
            input,
            result.context,
            config,
            deps
        );
        return (
            early ??
            (await acceptTrustedConnection(input, result.context, config, deps))
        );
    }
    if (result.result === 'known_device') {
        // Already-approved device: plain admit, no identity
        recordObservedSeen(input, config, deps);
        return {action: 'record_only'};
    }
    if (result.result === 'waiting_room') {
        if (
            await organizationDeletionStreams.isFenced(
                result.entry.organizationId || config.defaultOrganizationId
            )
        )
            return {action: 'rejected', reasonCode: 'identity_disabled'};
        await recordWaitingRoom(input, result.entry, config, deps);
        return {
            action: 'waiting_room',
            organizationId:
                result.entry.organizationId || config.defaultOrganizationId,
            observedTransport: transportOf(input, config),
            // What the device presented; credential-less is 'none' so default-org fan-out surfaces it
            authMethod: result.entry.authMethod,
            status: statusFromSafeDetail(safeDetail(input, config))
        };
    }
    await recordRejected(input, result.rejection.reasonCode, config, deps);
    return {action: 'rejected', reasonCode: result.rejection.reasonCode};
}

const HOUR_SEC = 3600;

// A valid credential must not mint rows for unseen ids: they go to the waiting room
async function unseenOrContestedId(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<ShellyIngressGateDecision | null> {
    const owner = await ownerOf(input.reportedExternalId, deps);
    if (owner === context.organizationId) return null;
    if (owner !== undefined) {
        await reportContestedId(input, context, config, deps);
        return null;
    }
    // Only an org-wide credential mints ids, on first sight; an id already waiting costs nothing
    if (!context.orgWide) return null;
    const waiting = await deps.isPendingInWaitingRoom({
        organizationId: context.organizationId,
        shellyID: input.reportedExternalId
    });
    if (!waiting && !(await newDeviceAllowed(context, config, deps))) {
        deps.recorder.incrementCounter(CONN_METRIC.newDeviceRateLimited);
        await recordRejected(
            input,
            'rate_limit_exceeded',
            config,
            deps,
            context
        );
        return {action: 'rejected', reasonCode: 'rate_limit_exceeded'};
    }
    const entry: WaitingRoomCandidate = {
        reportedExternalId: input.reportedExternalId,
        observedTransport: transportOf(input, config),
        securityModel: context.securityModel,
        authMethod:
            context.securityModel === 'certificate' ? 'certificate' : 'token',
        riskLevel: context.riskLevel,
        trustedCa: false,
        organizationId: context.organizationId,
        waitingRoomRecorded: true
    };
    await recordWaitingRoom(input, entry, config, deps);
    return {
        action: 'waiting_room',
        organizationId: context.organizationId,
        observedTransport: entry.observedTransport,
        authMethod: entry.authMethod,
        status: statusFromSafeDetail(safeDetail(input, config))
    };
}

async function newDeviceAllowed(
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<boolean> {
    const limit = config.newDevicesPerCredentialPerHour;
    if (limit === undefined || !context.credentialId) return true;
    return deps.consumeRateLimit(
        `device-ingress:new-devices:${context.credentialId}`,
        limit,
        HOUR_SEC
    );
}

// One audit row per (org, id) per hour, so a retry loop cannot flood it.
async function reportContestedId(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<void> {
    deps.recorder.incrementApplicationEvent('device_id_contested');
    const fresh = await deps.consumeRateLimit(
        `device-ingress:contested:${context.organizationId}:${input.reportedExternalId}`,
        1,
        HOUR_SEC
    );
    if (!fresh) return;
    await logDeviceIngressAudit({
        kind: 'handshake_rejected',
        organizationId: context.organizationId,
        actor: 'device',
        subjectId: input.reportedExternalId,
        success: false,
        details: {
            reasonCode: 'device_contested',
            credentialId: context.credentialId,
            reportedExternalId: input.reportedExternalId,
            transport: transportOf(input, config)
        }
    });
}

// Write-behind stamp of last-seen posture onto device.list; skipped if ingress off/no id
function recordObservedSeen(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: Pick<ShellyIngressGateDeps, 'recordDeviceSeen'>
): void {
    if (!config.enabled || !input.reportedExternalId) return;
    const transport = transportOf(input, config);
    deps.recordDeviceSeen({
        reportedExternalId: input.reportedExternalId,
        seenAtMs: Date.now(),
        posture: {
            transport,
            securityModel: 'direct_token',
            riskLevel: riskForIngress({
                securityModel: 'direct_token',
                transport
            }),
            credentialId: null
        }
    });
}

async function acceptTrustedConnection(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<ShellyIngressGateDecision> {
    deps.closeIdentityDeviceConnections(
        context.identityId,
        input.reportedExternalId,
        'same_device_reconnect'
    );
    // Reserve the cap slot synchronously so concurrent handshakes cannot all pass at cap-1
    const reservation = deps.limits.reserveConnectionSlot(
        remoteAddressHash(input.request, config),
        context,
        config,
        deps
    );
    if (reservation.reason) {
        await recordRejected(input, reservation.reason, config, deps, context);
        return {action: 'rejected', reasonCode: reservation.reason};
    }
    return acceptReservedConnection(input, context, config, deps, reservation);
}

async function acceptReservedConnection(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps,
    reservation: ConnectionReservation
): Promise<ShellyIngressGateDecision> {
    try {
        const rejection = await trustedConnectionRejection(
            input,
            context,
            config,
            deps
        );
        if (rejection) {
            await recordRejected(input, rejection, config, deps, context);
            return {action: 'rejected', reasonCode: rejection};
        }
        await settleTrustedSideEffects(input, context, config, deps);
        const connectionId = await recordTrustedConnection(
            input,
            context,
            config,
            deps
        );
        return {action: 'trusted', context, connectionId};
    } finally {
        reservation.release();
    }
}

// Guard phase, first failing gate wins; the cap was already enforced by the reservation
async function trustedConnectionRejection(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<DeviceIngressRejectionReason | null> {
    if (!(await orgHandshakeAllowed(context, config, deps))) {
        return 'rate_limit_exceeded';
    }
    if (!(await identityHandshakeAllowed(context, config, deps))) {
        return 'rate_limit_exceeded';
    }
    if (!(await bindTrustedFleetDevice(input, context, deps))) {
        return 'device_not_bound';
    }
    return null;
}

async function settleTrustedSideEffects(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<void> {
    await deps.approveOpenWaitingRoomForTrustedDevice({
        organizationId: context.organizationId,
        reportedExternalId: input.reportedExternalId,
        observedTransport: transportOf(input, config),
        identityId: context.identityId
    });
    // Buffer the seen stamp; the flusher bulk-writes it to device.list, so no DB on connect
    deps.recordDeviceSeen({
        reportedExternalId: input.reportedExternalId,
        seenAtMs: Date.now(),
        posture: {
            transport: context.transport,
            securityModel: context.securityModel,
            riskLevel: context.riskLevel,
            credentialId: context.credentialId
        }
    });
    // Durable presence queued; the flusher writes it in bulk (no DB on connect).
    deps.ingressStage(input.reportedExternalId, 'seen-queued');
    const completedSessions = await deps.markSetupSessionConnected({
        organizationId: context.organizationId,
        reportedExternalId: input.reportedExternalId
    });
    if (completedSessions > 0) {
        recordProvisioningSessionMetric(
            {
                outcome: 'connected',
                profile: 'unknown'
            },
            deps.recorder
        );
    }
}

async function recordTrustedConnection(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<string> {
    const connectionId = await deps.enqueueIngressConnection({
        organizationId: context.organizationId,
        identityId: context.identityId,
        credentialId: context.credentialId,
        reportedExternalId: input.reportedExternalId,
        observedTransport: transportOf(input, config),
        result: 'accepted',
        reasonCode: null,
        remoteAddressHash: remoteAddressHash(input.request, config),
        userAgent: userAgent(input.request),
        safeDetail: safeDetail(input, config)
    });
    recordConnectionMetric(
        {
            result: 'accepted',
            labels: {
                securityModel: context.securityModel,
                transport: context.transport,
                riskLevel: context.riskLevel
            }
        },
        deps.recorder
    );
    await logDeviceIngressAudit({
        kind: 'handshake_accepted',
        organizationId: context.organizationId,
        actor: 'device',
        subjectId: context.identityId,
        details: {
            credentialId: context.credentialId,
            // No credential => admitted by prior approval (enforce_new).
            grandfathered: context.credentialId === null,
            reportedExternalId: input.reportedExternalId,
            transport: transportOf(input, config),
            connectionId
        }
    });
    // Not awaited: settling a rotation must never delay or block the device.
    deps.settleRotationOnAcceptSafely({
        organizationId: context.organizationId,
        identityId: context.identityId,
        credentialId: context.credentialId
    });
    deps.registerConnection({
        connectionId,
        organizationId: context.organizationId,
        identityId: context.identityId,
        credentialId: context.credentialId,
        reportedExternalId: input.reportedExternalId,
        metricLabels: {
            securityModel: context.securityModel,
            transport: context.transport,
            riskLevel: context.riskLevel
        },
        remoteAddressHash: remoteAddressHash(input.request, config),
        close: input.closeConnection
    });
    return connectionId;
}

async function bindTrustedFleetDevice(
    input: ShellyIngressGateInput,
    context: TrustedConnectionContext,
    deps: Pick<
        ShellyIngressGateDeps,
        | 'ensureApprovedFleetDevice'
        | 'approvedDeviceOrg'
        | 'publishDeviceOrgBinding'
    >
): Promise<boolean> {
    const bound = await deps.ensureApprovedFleetDevice({
        organizationId: context.organizationId,
        reportedExternalId: input.reportedExternalId,
        overrideDenied: false,
        credentialProven: true
    });
    // Null: another org owns the row, or an operator denied the device.
    if (bound === null) return false;
    // First admission to this org, as a waiting-room approval does; reconnects skip the cache
    if (deps.approvedDeviceOrg(bound.externalId) !== bound.organizationId) {
        deps.publishDeviceOrgBinding(bound.externalId, bound.organizationId);
    }
    return true;
}

async function ipHandshakeAllowed(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<boolean> {
    return deps.consumeRateLimit(
        `device-ingress:ip:${remoteAddressHash(input.request, config) ?? 'unknown'}`,
        config.handshakesPerIpPerMinute
    );
}

async function orgHandshakeAllowed(
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<boolean> {
    return deps.consumeRateLimit(
        `device-ingress:org:${context.organizationId}`,
        config.handshakesPerOrgPerMinute
    );
}

async function identityHandshakeAllowed(
    context: TrustedConnectionContext,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<boolean> {
    return deps.consumeRateLimit(
        `device-ingress:identity:${context.identityId}`,
        config.handshakesPerIdentityPerMinute
    );
}

async function recordWaitingRoom(
    input: ShellyIngressGateInput,
    entry: WaitingRoomCandidate,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps
): Promise<void> {
    // Token devices land in the token's org, else the default; never the device-claimed id
    const organizationId = entry.organizationId || config.defaultOrganizationId;
    if (!organizationId) return;
    // New open devices live in the Redis waiting store; connect only buffers an audit row
    await deps.enqueueIngressConnection({
        organizationId,
        identityId: null,
        credentialId: null,
        reportedExternalId: input.reportedExternalId,
        observedTransport: transportOf(input, config),
        result: 'waiting_room',
        reasonCode: null,
        remoteAddressHash: remoteAddressHash(input.request, config),
        safeDetail: safeDetail(input, config),
        userAgent: userAgent(input.request)
    });
    recordConnectionMetric(
        {
            result: 'waiting_room',
            labels: {
                securityModel: entry.securityModel,
                transport: transportOf(input, config),
                riskLevel: entry.riskLevel
            }
        },
        deps.recorder
    );
    await logDeviceIngressAudit({
        kind: 'handshake_waiting_room',
        organizationId,
        actor: 'device',
        subjectId: input.reportedExternalId,
        details: {
            reportedExternalId: input.reportedExternalId,
            transport: transportOf(input, config)
        }
    });
}

// Transient throttles must not cool a device out: retry soon, and the src key is spoofable
const COOLDOWN_EXEMPT_REASONS = new Set<DeviceIngressRejectionReason>([
    'rate_limit_exceeded',
    'connection_cap_reached'
]);

async function recordRejected(
    input: ShellyIngressGateInput,
    reasonCode: DeviceIngressRejectionReason,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps,
    context?: TrustedConnectionContext
): Promise<void> {
    const organizationId =
        context?.organizationId ?? config.defaultOrganizationId;
    if (!organizationId) return;
    const connectionId = await deps.enqueueIngressConnection({
        organizationId,
        identityId: context?.identityId ?? null,
        credentialId: context?.credentialId ?? null,
        reportedExternalId: input.reportedExternalId,
        observedTransport: transportOf(input, config),
        result: 'rejected',
        reasonCode,
        remoteAddressHash: remoteAddressHash(input.request, config),
        userAgent: userAgent(input.request),
        safeDetail: safeDetail(input, config)
    });
    recordConnectionMetric(
        {
            result: 'rejected',
            labels: {
                securityModel: context?.securityModel ?? 'direct_token',
                transport: transportOf(input, config),
                riskLevel:
                    context?.riskLevel ?? fallbackRiskLevel(input, config)
            }
        },
        deps.recorder
    );
    await deps.recordRejection({
        organizationId,
        identityId: context?.identityId ?? null,
        credentialId: context?.credentialId ?? null,
        reasonCode,
        severity: rejectionSeverityFor(reasonCode),
        reportedExternalId: input.reportedExternalId,
        observedTransport: transportOf(input, config),
        safeDetail: safeDetail(input, config)
    });
    recordRejectionMetric(
        {
            reason: reasonCode,
            severity: rejectionSeverityFor(reasonCode),
            transport: transportOf(input, config)
        },
        deps.recorder
    );
    await markRejectedInStore(
        organizationId,
        input.reportedExternalId,
        remoteAddressHash(input.request, config) ?? 'noip',
        !COOLDOWN_EXEMPT_REASONS.has(reasonCode)
    );
    await logDeviceIngressAudit({
        kind: 'handshake_rejected',
        organizationId,
        actor: 'device',
        subjectId: context?.identityId ?? input.reportedExternalId,
        details: {
            credentialId: context?.credentialId,
            reportedExternalId: input.reportedExternalId,
            transport: transportOf(input, config),
            reasonCode,
            connectionId
        },
        success: false
    });
}

function fallbackRiskLevel(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig
): DeviceIngressRiskLevel {
    return transportOf(input, config) === 'ws' ? 'legacy' : 'compatible';
}

async function markRejectedInStore(
    organizationId: string,
    shellyID: string,
    sourceKey: string,
    withCooldown: boolean
): Promise<void> {
    // Lazy import keeps pure tests off the Redis barrel.
    const {dropPending, markRejected} = await import(
        '../../../WaitingRoom/redisWaitingStore.js'
    );
    if (withCooldown) await markRejected(organizationId, shellyID, sourceKey);
    await dropPending(organizationId, shellyID);
}

export async function isPendingInWaitingStore(input: {
    organizationId: string;
    shellyID: string;
}): Promise<boolean> {
    // Lazy import keeps pure tests off the Redis barrel.
    const {isPending} = await import(
        '../../../WaitingRoom/redisWaitingStore.js'
    );
    return isPending(input.organizationId, input.shellyID);
}

export async function consumeIngressRateLimit(
    key: string,
    capacity: number,
    windowSec = 60
): Promise<boolean> {
    // Lazy import avoids pulling full Redis/runtime config into pure tests.
    const {rateLimiter} = await import(
        '../../../../../../../platform/redis/services/redisServices.service.js'
    );
    return rateLimiter.consume(key, capacity, capacity / windowSec);
}

function tokenFromRequest(request: IncomingMessage): string | null {
    return queryValue(request, 'token') ?? bearerToken(request);
}

function queryValue(request: IncomingMessage, name: string): string | null {
    const url = new URL(request.url ?? '/', 'ws://fleet-manager.local');
    const value = url.searchParams.get(name);
    return value && value.length > 0 ? value : null;
}

function bearerToken(request: IncomingMessage): string | null {
    const header = request.headers.authorization;
    if (typeof header !== 'string') return null;
    const match = /^Bearer\s+(.+)$/i.exec(header.trim());
    return match?.[1] ?? null;
}

function certificateFingerprintFromRequest(
    request: IncomingMessage,
    config: ShellyIngressGateConfig
): string | null {
    return (
        certificateFingerprintFromHeader(request, config) ??
        certificateFingerprintFromPemHeader(request, config) ??
        peerCertificateFingerprint(request)
    );
}

function certificateFingerprintFromHeader(
    request: IncomingMessage,
    config: ShellyIngressGateConfig
): string | null {
    if (!config.trustedCertFingerprintHeader) return null;
    // Forwarded cert is believed only from the trusted proxy and only when device mTLS is on
    if (
        !certificateHeadersTrusted(
            request,
            config.trustedProxyCidrs,
            config.mtlsEnabled
        )
    ) {
        return null;
    }
    const value =
        request.headers[config.trustedCertFingerprintHeader.toLowerCase()];
    if (Array.isArray(value)) return normalizeFingerprint(value[0]);
    return normalizeFingerprint(value);
}

function certificateFingerprintFromPemHeader(
    request: IncomingMessage,
    config: ShellyIngressGateConfig
): string | null {
    return fingerprintFromPem(certificatePemFromHeader(request, config));
}

function peerCertificateFingerprint(request: IncomingMessage): string | null {
    const socket = request.socket as TLSSocket;
    if (!socket.encrypted || typeof socket.getPeerCertificate !== 'function') {
        return null;
    }
    const certificate = socket.getPeerCertificate();
    return normalizeFingerprint(certificate?.fingerprint256);
}

// Leaf PEM from direct TLS or a trusted mTLS proxy.
function certificatePemFromRequest(
    request: IncomingMessage,
    config: ShellyIngressGateConfig
): string | null {
    return (
        certificatePemFromHeader(request, config) ?? peerCertificatePem(request)
    );
}

function certificatePemFromHeader(
    request: IncomingMessage,
    config: ShellyIngressGateConfig
): string | null {
    if (!config.trustedCertPemHeader) return null;
    if (
        !certificateHeadersTrusted(
            request,
            config.trustedProxyCidrs,
            config.mtlsEnabled
        )
    ) {
        return null;
    }
    const value = firstHeaderValue(
        request.headers[config.trustedCertPemHeader.toLowerCase()]
    );
    return normalizePemHeader(value);
}

function peerCertificatePem(request: IncomingMessage): string | null {
    const socket = request.socket as TLSSocket;
    if (!socket.encrypted || typeof socket.getPeerCertificate !== 'function') {
        return null;
    }
    const der = socket.getPeerCertificate()?.raw;
    if (!der || der.length === 0) return null;
    const base64 =
        der
            .toString('base64')
            .match(/.{1,64}/g)
            ?.join('\n') ?? '';
    return `-----BEGIN CERTIFICATE-----\n${base64}\n-----END CERTIFICATE-----\n`;
}

function remoteAddressHash(
    request: IncomingMessage,
    config: ShellyIngressGateConfig
): string | null {
    // Behind the trusted proxy key on the device's real IP so limits are not shared fleet-wide
    return hashRemoteAddress(clientAddress(request, config.trustedProxyCidrs));
}

// Untrusted forwarded headers are ignored and counted: a spoof or a proxy not yet trusted
function noteUntrustedForwardedHeaders(
    request: IncomingMessage,
    config: ShellyIngressGateConfig,
    recorder: ObservabilityRecorder
): void {
    const forwarded =
        request.headers['x-forwarded-for'] ??
        request.headers['x-forwarded-proto'];
    if (forwarded === undefined) return;
    if (proxyPeerTrusted(request, config.trustedProxyCidrs)) return;
    recorder.incrementCounter(CONN_METRIC.deviceIngressProxyUntrustedTotal);
}

// Transport the server saw: TLS, or a trusted proxy saying https/wss; never a config label
function transportOf(
    input: Pick<ShellyIngressGateInput, 'request'>,
    config: ShellyIngressGateConfig
): DeviceIngressTransport {
    return observedTransport(input.request, config.trustedProxyCidrs);
}

function userAgent(request: IncomingMessage): string | null {
    const header = request.headers['user-agent'];
    if (Array.isArray(header)) return header[0] ?? null;
    return header ?? null;
}

function safeDetail(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig
): Record<string, unknown> {
    return buildIngressSafeDetail({
        reportedExternalId: input.reportedExternalId,
        requestSummary: {
            url: input.request.url,
            userAgent: userAgent(input.request)
        },
        rawData: input.rawData,
        maxBytes: config.safeDetailBytes
    });
}

export function readShellyIngressGateConfig(): ShellyIngressGateConfig {
    return {
        enabled: tuning.deviceIngress.enabled,
        enforcementMode: tuning.deviceIngress.enforcementMode,
        waitingRoomEnabled: tuning.deviceIngress.waitingRoomEnabled,
        allowPlainWs: tuning.deviceIngress.allowPlainWs,
        defaultOrganizationId: tuning.deviceIngress.defaultOrganizationId,
        mtlsEnabled: tuning.deviceIngress.mtlsEnabled,
        maxPayloadBytes: tuning.deviceIngress.maxPayloadBytes,
        maxConnectionsPerIdentity:
            tuning.deviceIngress.maxConnectionsPerIdentity,
        maxConnectionsPerOrg: tuning.deviceIngress.maxConnectionsPerOrg,
        maxConnectionsPerIp: tuning.deviceIngress.maxConnectionsPerIp,
        handshakesPerIpPerMinute: tuning.deviceIngress.handshakesPerIpPerMinute,
        reconnectIpKeyMax: tuning.deviceIngress.reconnectIpKeyMax,
        reconnectIpWindowMs: tuning.deviceIngress.reconnectIpWindowMs,
        reconnectIpMaxPerWindow: tuning.deviceIngress.reconnectIpMaxPerWindow,
        reconnectIpBlockMs: tuning.deviceIngress.reconnectIpBlockMs,
        handshakesPerOrgPerMinute:
            tuning.deviceIngress.handshakesPerOrgPerMinute,
        handshakesPerIdentityPerMinute:
            tuning.deviceIngress.handshakesPerIdentityPerMinute,
        trustedCertFingerprintHeader:
            tuning.deviceIngress.trustedCertFingerprintHeader,
        trustedCertPemHeader: tuning.deviceIngress.trustedCertPemHeader,
        trustedProxyCidrs: tuning.deviceIngress.trustedProxyCidrs,
        safeDetailBytes: tuning.deviceIngress.rejectionDetailMaxBytes,
        newDevicesPerCredentialPerHour:
            tuning.deviceIngress.newDevicesPerCredentialPerHour
    };
}

// The enforcing path of the gate: size, per-IP budget, then the handshake.
async function evaluateEnforcedHandshake(
    input: ShellyIngressGateInput,
    config: ShellyIngressGateConfig,
    deps: ShellyIngressGateDeps,
    startMs: number
): Promise<ShellyIngressGateDecision> {
    try {
        if (payloadTooLarge(input.rawData, config)) {
            await recordRejected(input, 'malformed_handshake', config, deps);
            return {action: 'rejected', reasonCode: 'malformed_handshake'};
        }
        if (!(await ipHandshakeAllowed(input, config, deps))) {
            await recordRejected(input, 'rate_limit_exceeded', config, deps);
            return {action: 'rejected', reasonCode: 'rate_limit_exceeded'};
        }

        const result = await evaluateHandshakeForRequest(input, config, deps);
        return handleHandshakeResult(input, result, config, deps);
    } finally {
        recordHandshakeDuration(performance.now() - startMs, deps.recorder);
    }
}

/** What ShellyIngressGate offers its takers. */
interface ShellyIngressGateContract
    extends Pick<
        ShellyIngressGate,
        | 'evaluateShellyIngressGate'
        | 'admitRecognizedConnection'
        | 'unregisterShellyIngressConnection'
    > {}

@Injectable()
export class ShellyIngressGate implements ShellyIngressGateContract {
    public constructor(
        private readonly registry: ConnectionRegistry,
        private readonly ingressTrace: IngressTrace,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    private gateDeps(
        callerDeps: ShellyIngressGateCallerDeps
    ): ShellyIngressGateDeps {
        return {
            ...callerDeps,
            ingressStage: (shellyID, stage, detail) =>
                this.ingressTrace.ingressStage(shellyID, stage, detail),
            recorder: this.observabilityRecorder
        };
    }

    public async evaluateShellyIngressGate(
        input: ShellyIngressGateInput,
        callerDeps: ShellyIngressGateCallerDeps
    ): Promise<ShellyIngressGateDecision> {
        const deps = this.gateDeps(callerDeps);
        const config = deps.config();
        const startMs = performance.now();
        noteUntrustedForwardedHeaders(input.request, config, deps.recorder);
        // Keyed on peer IP so shellyID rotation cannot evade the cap; bounds record_only floods
        if (
            !deps.limits.ipReconnectAllowed(
                remoteAddressHash(input.request, config),
                config
            )
        ) {
            if (enforcementBehavior(config).useLegacyPath) {
                return {action: 'rejected', reasonCode: 'rate_limit_exceeded'};
            }
            await recordRejected(input, 'rate_limit_exceeded', config, deps);
            return {action: 'rejected', reasonCode: 'rate_limit_exceeded'};
        }
        // Runs before the record_only short circuit; ids are never cleaned, two could collapse
        if (input.srcUnsafe || !isSafeDeviceId(input.reportedExternalId)) {
            return refuseMalformedId(input, config, deps);
        }
        const owner = await ownerOf(input.reportedExternalId, deps);
        if (owner && (await organizationDeletionStreams.isFenced(owner)))
            return {action: 'rejected', reasonCode: 'identity_disabled'};
        const transportRejection = deploymentTransportRejectionReason(
            transportOf(input, config),
            config
        );
        if (transportRejection) {
            if (enforcementBehavior(config).useLegacyPath) {
                recordRejectionMetric(
                    {
                        reason: transportRejection,
                        severity: rejectionSeverityFor(transportRejection),
                        transport: transportOf(input, config)
                    },
                    deps.recorder
                );
            } else {
                await recordRejected(input, transportRejection, config, deps);
            }
            return {action: 'rejected', reasonCode: transportRejection};
        }
        if (enforcementBehavior(config).useLegacyPath) {
            const decision = await legacyDecision(input, config, deps, owner);
            if (decision.action !== 'rejected')
                recordObservedSeen(input, config, deps);
            return decision;
        }
        return evaluateEnforcedHandshake(input, config, deps, startMs);
    }

    public admitRecognizedConnection(
        input: RecognizedAdmissionInput,
        deps: ShellyIngressGateCallerDeps
    ): RecognizedAdmission {
        const config = deps.config();
        const remoteHash = remoteAddressHash(input.request, config);
        const orgFull =
            deps.countOrganizationConnections(input.organizationId) +
                deps.limits.reservedOn('organization', input.organizationId) >=
            config.maxConnectionsPerOrg;
        const addressFull =
            deps.countRemoteAddressConnections(remoteHash) +
                deps.limits.reservedOn('remoteAddress', remoteHash) >=
            config.maxConnectionsPerIp;
        if (orgFull || addressFull) {
            if (!enforcementBehavior(config).useLegacyPath) {
                return {reason: 'connection_cap_reached', connectionId: null};
            }
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceIngressCapWouldRefuseTotal
            );
        }
        const connectionId = `recognized:${randomUUID()}`;
        const transport = transportOf(input, config);
        deps.registerConnection({
            connectionId,
            organizationId: input.organizationId,
            // Unique per socket: a claimed id never fills a real device's identity cap.
            identityId: `unverified:${connectionId}`,
            credentialId: null,
            reportedExternalId: input.reportedExternalId,
            metricLabels: {
                securityModel: 'direct_token',
                transport,
                riskLevel: riskForIngress({
                    securityModel: 'direct_token',
                    transport
                })
            },
            remoteAddressHash: remoteHash,
            close: input.closeConnection
        });
        return {reason: null, connectionId};
    }

    public unregisterShellyIngressConnection(
        connectionId: string,
        deps: Pick<ShellyIngressGateDeps, 'unregisterConnection'> = {
            unregisterConnection: (id) => this.registry.unregisterConnection(id)
        }
    ): void {
        deps.unregisterConnection(connectionId);
    }
}
