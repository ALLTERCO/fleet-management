import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import {
    deviceTrustCache,
    deviceTrustSignals
} from '@platform/redis/services/redisServices.service';
import {getLogger} from '@platform/shared/services/logging/logger';

import {CONN_METRIC} from '../../types/deviceConnectionMetrics.types';
import {indexLookupKey} from '../../utils/deviceConnectionTrustCache.util';
import {AccessChangeWatch} from '../../utils/WaitingRoom/accessChangeWatch';

import type {
    findCertificateCredential,
    findTokenCredential
} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import type {
    DeviceIngressLookupCredential,
    DeviceIngressTokenLookupCredential
} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';

type TokenFinder = typeof findTokenCredential;
type CertificateFinder = typeof findCertificateCredential;
type AccessControlReader = (shellyID: string) => Promise<number>;

const TOKEN_PREFIX = 'tok:';
const CERT_PREFIX = 'cert:';
const ACCESS_PREFIX = 'ac:';

/** What DeviceTrustCache offers its takers. */
interface DeviceTrustCacheContract
    extends Pick<
        DeviceTrustCache,
        | 'findTokenCredentialCached'
        | 'findCertificateCredentialCached'
        | 'invalidateCredential'
        | 'invalidateIdentity'
        | 'readAccessControlCached'
        | 'invalidateAccessControl'
        | 'setPeerAccessChangeHandler'
        | 'subscribeDeviceTrustInvalidations'
        | 'clearDeviceTrustCacheIndexForTests'
    > {}

@Injectable()
export class DeviceTrustCache implements DeviceTrustCacheContract {
    private readonly logger = getLogger('device-trust-cache');

    // Lets an id-keyed eviction reach the hash-keyed cache entries.
    private readonly lookupKeysByCredential = new Map<string, Set<string>>();

    private readonly lookupKeysByIdentity = new Map<string, Set<string>>();

    // Set once by the Waiting Room, which owns the sockets held when access changes
    private peerAccessChangeHandler: ((externalId: string) => void) | null =
        null;

    public constructor(
        private readonly accessChangeWatch: AccessChangeWatch,
        private readonly observabilityRecorder: ObservabilityRecorder
    ) {}

    async readAccessControlCached(
        shellyID: string,
        reader: AccessControlReader
    ): Promise<number> {
        const key = ACCESS_PREFIX + shellyID;
        const cached = await deviceTrustCache.get(key);
        if (cached !== null) {
            this.observabilityRecorder.incrementCounter(
                CONN_METRIC.deviceTrustCacheHitsTotal
            );
            return Number(cached);
        }
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTrustCacheMissesTotal
        );
        const value = await reader(shellyID);
        if (Number.isFinite(value)) {
            await deviceTrustCache.set(
                key,
                String(value),
                DeviceTrustCache.ttl()
            );
        }
        return value;
    }

    private async evictAccessControlLocal(externalId: string): Promise<void> {
        // Local and peer changes both pass here, so a registration read in flight sees it.
        this.accessChangeWatch.noteAccessChange(externalId);
        await deviceTrustCache.del(ACCESS_PREFIX + externalId);
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTrustCacheEvictionsTotal
        );
    }

    async invalidateAccessControl(externalId: string): Promise<void> {
        await this.evictAccessControlLocal(externalId);
        await deviceTrustSignals.publish({
            kind: 'access-control-changed',
            externalId
        });
    }

    private trackCredentialLookup(
        credential: DeviceIngressLookupCredential,
        key: string
    ): void {
        indexLookupKey(this.lookupKeysByCredential, credential.id, key);
        indexLookupKey(this.lookupKeysByIdentity, credential.identityId, key);
    }

    private async writeCachedCredential(
        key: string,
        credential: DeviceIngressLookupCredential
    ): Promise<void> {
        this.trackCredentialLookup(credential, key);
        await deviceTrustCache.set(
            key,
            JSON.stringify(credential),
            DeviceTrustCache.ttl()
        );
    }

    // Never cache a miss: a later mint must not stay masked.
    async findTokenCredentialCached(
        input: {tokenHash: string},
        finder: TokenFinder
    ): Promise<DeviceIngressTokenLookupCredential | null> {
        const key = TOKEN_PREFIX + input.tokenHash;
        const cached =
            await DeviceTrustCache.readCachedCredential<DeviceIngressTokenLookupCredential>(
                key,
                this.observabilityRecorder
            );
        if (cached) return cached;
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTrustCacheMissesTotal
        );
        const credential = await finder(input);
        if (credential) await this.writeCachedCredential(key, credential);
        return credential;
    }

    async findCertificateCredentialCached(
        input: {fingerprint: string},
        finder: CertificateFinder
    ): Promise<DeviceIngressLookupCredential | null> {
        const key = CERT_PREFIX + input.fingerprint;
        const cached =
            await DeviceTrustCache.readCachedCredential<DeviceIngressLookupCredential>(
                key,
                this.observabilityRecorder
            );
        if (cached) return cached;
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTrustCacheMissesTotal
        );
        const credential = await finder(input);
        if (credential) await this.writeCachedCredential(key, credential);
        return credential;
    }

    private dropCredentialIndex(credentialId: string): Set<string> {
        const keys = this.lookupKeysByCredential.get(credentialId);
        this.lookupKeysByCredential.delete(credentialId);
        return keys ?? new Set<string>();
    }

    private dropIdentityIndex(identityId: string): Set<string> {
        const keys = this.lookupKeysByIdentity.get(identityId);
        this.lookupKeysByIdentity.delete(identityId);
        return keys ?? new Set<string>();
    }

    private async evictCredentialLocal(
        credentialId: string,
        identityId?: string
    ): Promise<void> {
        const keys = this.dropCredentialIndex(credentialId);
        if (identityId) {
            for (const key of this.dropIdentityIndex(identityId)) keys.add(key);
        }
        await DeviceTrustCache.evictLookupKeys(keys);
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTrustCacheEvictionsTotal
        );
    }

    private async evictIdentityLocal(identityId: string): Promise<void> {
        await DeviceTrustCache.evictLookupKeys(
            this.dropIdentityIndex(identityId)
        );
        this.observabilityRecorder.incrementCounter(
            CONN_METRIC.deviceTrustCacheEvictionsTotal
        );
    }

    // Evict here and on peers — no instance may serve stale trust.
    async invalidateCredential(input: {
        credentialId: string;
        identityId?: string;
    }): Promise<void> {
        await this.evictCredentialLocal(input.credentialId, input.identityId);
        await deviceTrustSignals.publish({
            kind: 'credential-changed',
            credentialId: input.credentialId,
            identityId: input.identityId
        });
    }

    async invalidateIdentity(identityId: string): Promise<void> {
        await this.evictIdentityLocal(identityId);
        await deviceTrustSignals.publish({
            kind: 'credential-changed',
            identityId
        });
    }

    setPeerAccessChangeHandler(
        handler: ((externalId: string) => void) | null
    ): void {
        this.peerAccessChangeHandler = handler;
    }

    async subscribeDeviceTrustInvalidations(): Promise<void> {
        // Fired without await — log, don't let it escape.
        const logEvictError = (err: unknown): void =>
            this.logger.error('trust-cache evict failed', {err});
        await deviceTrustSignals.on((signal) => {
            if (signal.kind === 'access-control-changed' && signal.externalId) {
                void this.evictAccessControlLocal(signal.externalId).catch(
                    logEvictError
                );
                this.peerAccessChangeHandler?.(signal.externalId);
                return;
            }
            if (signal.credentialId) {
                void this.evictCredentialLocal(
                    signal.credentialId,
                    signal.identityId
                ).catch(logEvictError);
            } else if (signal.identityId) {
                void this.evictIdentityLocal(signal.identityId).catch(
                    logEvictError
                );
            }
        });
    }

    clearDeviceTrustCacheIndexForTests(): void {
        this.lookupKeysByCredential.clear();
        this.lookupKeysByIdentity.clear();
    }

    private static ttl(): number {
        return tuning.deviceIngress.trustCacheTtlSec;
    }

    private static async readCachedCredential<T>(
        key: string,
        recorder: ObservabilityRecorder
    ): Promise<T | null> {
        const cached = await deviceTrustCache.get(key);
        if (cached === null) return null;
        recorder.incrementCounter(CONN_METRIC.deviceTrustCacheHitsTotal);
        return JSON.parse(cached) as T;
    }

    private static async evictLookupKeys(
        keys: Set<string> | undefined
    ): Promise<void> {
        if (!keys) return;
        for (const key of keys) await deviceTrustCache.del(key);
    }
}
