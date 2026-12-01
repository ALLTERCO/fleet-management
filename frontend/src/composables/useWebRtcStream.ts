import {onUnmounted, type Ref, ref, watch} from 'vue';

import {FLEET_MANAGER_HTTP} from '@/constants';
import {readDevModeToken} from '@/helpers/devModeToken';
import {formatRpcError} from '@/helpers/domainErrors';
import {rpcErrorMessage} from '@/helpers/rpcError';
import {createStaleGuard, type StaleGuard} from '@/stores/staleGuard';
import {sendRPC} from '@/tools/websocket';

// STUN the device uses to prepare its offer.
const ICE_SERVERS: RTCIceServer[] = [{urls: 'stun:stun.shelly.cloud:3478'}];

// String form for the Streamer.Offer `ice_servers` param.
const FORMATTED_SERVERS = ICE_SERVERS.flatMap((server) => {
    const urls = typeof server.urls === 'string' ? [server.urls] : server.urls;
    return urls.map((url) =>
        server.username && typeof server.credential === 'string'
            ? url.replace(':', `://${server.username}:${server.credential}@`)
            : url
    );
});

const CONNECTION_TIMEOUT = 15_000;
// Low: each reconnect opens a fresh session, and slots are limited.
const MAX_RECONNECTS = 5;
const RECONNECT_DELAY = 1_000;

// Ref-counted session per camera: all viewers share one slot, freed when the
// last leaves. State fans out to each viewer's own refs.

export interface StreamDiagnostics {
    connection: RTCPeerConnectionState;
    streamId: number;
    bitrateKbps: number | null;
    fps: number | null;
    framesDropped: number | null;
    packetsLost: number | null;
    jitterMs: number | null;
    rttMs: number | null;
    codec: string | null;
    width: number | null;
    height: number | null;
    renderedFps: number | null;
    jitterBufferMs: number | null;
    decodeMs: number | null;
    freezeCount: number | null;
    freezeDurationSeconds: number | null;
    localCandidateType: string | null;
    remoteCandidateType: string | null;
    localProtocol: string | null;
    remoteProtocol: string | null;
}

const DIAGNOSTICS_INTERVAL = 1_000;

interface Subscriber {
    streaming: Ref<boolean>;
    connecting: Ref<boolean>;
    error: Ref<string | null>;
    videoEl: Ref<HTMLVideoElement | null>;
    diagnosticsEnabled: Ref<boolean>;
    diagnostics: Ref<StreamDiagnostics | null>;
    diagnosticsError: Ref<string | null>;
    playbackError: string | null;
    bindingGuard: StaleGuard;
}

interface Session {
    shellyID: string;
    connectionGuard: StaleGuard;
    reconnectTimer: ReturnType<typeof setTimeout> | null;
    mediaCleanup: (() => void) | null;
    diagnosticsTimer: ReturnType<typeof setTimeout> | null;
    diagnosticsRunning: boolean;
    diagnosticsGeneration: number;
    previousStats: RTCInboundRtpStreamStats | null;
    pc: RTCPeerConnection | null;
    sessionId: string | null;
    stream: MediaStream | null;
    streamId: number;
    reconnectCount: number;
    stopped: boolean;
    pausedForHidden: boolean;
    connectTimer: ReturnType<typeof setTimeout> | null;
    subs: Set<Subscriber>;
    live: boolean; // connected peer receiving video
    busy: boolean; // connecting/negotiating
    err: string | null;
}

const sessions = new Map<string, Session>();

// Last session id per camera, so the unload beacon can free the slot.
const lastSession = new Map<string, string>();

// A slots-full camera answers Offer with a preparation timeout.
export function busyMessage(raw: string | undefined): string {
    const m = raw ?? '';
    if (/preparation timeout|busy|in use|slot|too many/i.test(m)) {
        return 'Camera busy. All stream slots are in use, try again shortly.';
    }
    return m || 'Failed to start stream';
}

function getSession(shellyID: string): Session {
    let s = sessions.get(shellyID);
    if (!s) {
        s = {
            shellyID,
            connectionGuard: createStaleGuard(),
            reconnectTimer: null,
            mediaCleanup: null,
            diagnosticsTimer: null,
            diagnosticsRunning: false,
            diagnosticsGeneration: 0,
            previousStats: null,
            pc: null,
            sessionId: null,
            stream: null,
            streamId: 0,
            reconnectCount: 0,
            stopped: false,
            pausedForHidden: false,
            connectTimer: null,
            subs: new Set(),
            live: false,
            busy: false,
            err: null
        };
        sessions.set(shellyID, s);
    }
    return s;
}

function callFm<T = unknown>(
    shellyID: string,
    method: string,
    params: Record<string, unknown>
): Promise<T> {
    return sendRPC<T>('FLEET_MANAGER', method, {shellyID, ...params});
}

// Push the session's state onto every viewer so they all reflect the same slot.
function fanout(s: Session) {
    updateDiagnostics(s);
    for (const sub of s.subs) {
        sub.streaming.value = s.live;
        sub.connecting.value = s.busy;
        sub.error.value = sub.playbackError ?? s.err;
    }
}

function wantsDiagnostics(s: Session) {
    return Boolean(
        s.pc &&
            s.live &&
            [...s.subs].some((sub) => sub.diagnosticsEnabled.value)
    );
}

function stopDiagnostics(s: Session) {
    if (s.diagnosticsTimer) clearTimeout(s.diagnosticsTimer);
    s.diagnosticsTimer = null;
    s.diagnosticsRunning = false;
    s.diagnosticsGeneration++;
    s.previousStats = null;
    for (const sub of s.subs) {
        sub.diagnostics.value = null;
        sub.diagnosticsError.value = null;
    }
}

function updateDiagnostics(s: Session) {
    if (!wantsDiagnostics(s)) {
        if (s.diagnosticsRunning) stopDiagnostics(s);
        return;
    }
    if (s.diagnosticsRunning) return;
    s.diagnosticsRunning = true;
    void collectDiagnostics(s, s.diagnosticsGeneration);
}

interface ReceiveSample {
    current?: RTCInboundRtpStreamStats;
    previous: RTCInboundRtpStreamStats | null;
    seconds: number;
}

interface CandidateRoute {
    candidateType?: string;
    protocol?: string;
}

function counterDelta(
    sample: ReceiveSample,
    field: keyof RTCInboundRtpStreamStats
): number | null {
    const current = sample.current?.[field];
    const previous = sample.previous?.[field];
    return sample.seconds > 0 &&
        typeof current === 'number' &&
        typeof previous === 'number' &&
        Number.isFinite(current) &&
        Number.isFinite(previous) &&
        current >= previous
        ? current - previous
        : null;
}

function counterRate(
    sample: ReceiveSample,
    field: keyof RTCInboundRtpStreamStats
): number | null {
    const delta = counterDelta(sample, field);
    return delta === null ? null : delta / sample.seconds;
}

function averageMilliseconds(
    sample: ReceiveSample,
    fields: {
        duration: keyof RTCInboundRtpStreamStats;
        count: keyof RTCInboundRtpStreamStats;
    }
): number | null {
    const duration = counterDelta(sample, fields.duration);
    const count = counterDelta(sample, fields.count);
    return duration !== null && count !== null && count > 0
        ? (duration * 1000) / count
        : null;
}

function nonNegativeNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? value
        : null;
}

function receiveDiagnostics(
    s: Session,
    report: RTCStatsReport
): StreamDiagnostics {
    const inbound = [...report.values()].find(
        (stat) => stat.type === 'inbound-rtp' && stat.kind === 'video'
    ) as RTCInboundRtpStreamStats | undefined;
    const previous = s.previousStats;
    const sample: ReceiveSample = {
        current: inbound,
        previous,
        seconds:
            inbound && previous && inbound.id === previous.id
                ? (inbound.timestamp - previous.timestamp) / 1000
                : 0
    };
    const transport = inbound?.transportId
        ? (report.get(inbound.transportId) as RTCTransportStats | undefined)
        : undefined;
    const pair = transport?.selectedCandidatePairId
        ? (report.get(transport.selectedCandidatePairId) as
              | RTCIceCandidatePairStats
              | undefined)
        : undefined;
    const local = pair?.localCandidateId
        ? (report.get(pair.localCandidateId) as CandidateRoute | undefined)
        : undefined;
    const remote = pair?.remoteCandidateId
        ? (report.get(pair.remoteCandidateId) as CandidateRoute | undefined)
        : undefined;
    const codec = inbound?.codecId
        ? (report.get(inbound.codecId) as
              | Pick<RTCRtpCodec, 'mimeType'>
              | undefined)
        : undefined;
    const bytesPerSecond = counterRate(sample, 'bytesReceived');
    s.previousStats = inbound ?? null;
    return {
        connection: s.pc?.connectionState ?? 'closed',
        streamId: s.streamId,
        bitrateKbps:
            bytesPerSecond === null ? null : (bytesPerSecond * 8) / 1000,
        fps:
            nonNegativeNumber(inbound?.framesPerSecond) ??
            counterRate(sample, 'framesDecoded'),
        renderedFps: counterRate(sample, 'framesRendered'),
        jitterBufferMs: averageMilliseconds(sample, {
            duration: 'jitterBufferDelay',
            count: 'jitterBufferEmittedCount'
        }),
        decodeMs: averageMilliseconds(sample, {
            duration: 'totalDecodeTime',
            count: 'framesDecoded'
        }),
        freezeCount: nonNegativeNumber(inbound?.freezeCount),
        freezeDurationSeconds: nonNegativeNumber(inbound?.totalFreezesDuration),
        framesDropped: nonNegativeNumber(inbound?.framesDropped),
        packetsLost: inbound?.packetsLost ?? null,
        jitterMs: inbound?.jitter !== undefined ? inbound.jitter * 1000 : null,
        rttMs:
            pair?.currentRoundTripTime !== undefined
                ? pair.currentRoundTripTime * 1000
                : null,
        codec: codec?.mimeType ?? null,
        width: inbound?.frameWidth ?? null,
        height: inbound?.frameHeight ?? null,
        localCandidateType: local?.candidateType ?? null,
        remoteCandidateType: remote?.candidateType ?? null,
        localProtocol: local?.protocol ?? null,
        remoteProtocol: remote?.protocol ?? null
    };
}

async function collectDiagnostics(s: Session, generation: number) {
    const pc = s.pc;
    if (!pc || !wantsDiagnostics(s)) return;
    try {
        const report = await pc.getStats();
        if (
            generation !== s.diagnosticsGeneration ||
            pc !== s.pc ||
            !wantsDiagnostics(s)
        )
            return;
        const snapshot = receiveDiagnostics(s, report);
        for (const sub of s.subs) {
            if (!sub.diagnosticsEnabled.value) continue;
            sub.diagnostics.value = snapshot;
            sub.diagnosticsError.value = null;
        }
    } catch (error: unknown) {
        if (generation !== s.diagnosticsGeneration) return;
        for (const sub of s.subs) {
            if (!sub.diagnosticsEnabled.value) continue;
            sub.diagnostics.value = null;
            sub.diagnosticsError.value =
                error instanceof Error
                    ? error.message
                    : 'Stream statistics unavailable';
        }
    } finally {
        if (
            generation === s.diagnosticsGeneration &&
            pc === s.pc &&
            wantsDiagnostics(s)
        ) {
            s.diagnosticsTimer = setTimeout(() => {
                void collectDiagnostics(s, generation);
            }, DIAGNOSTICS_INTERVAL);
        }
    }
}

function bindVideo(s: Session, sub: Subscriber) {
    const el = sub.videoEl.value;
    const stream = s.stream;
    if (!el || !stream) return;
    const token = sub.bindingGuard.bump();
    sub.playbackError = null;
    sub.error.value = s.err;
    el.srcObject = stream;
    el.muted = true;
    el.play().catch((error: unknown) => {
        if (
            sub.bindingGuard.isStale(token) ||
            !s.subs.has(sub) ||
            el !== sub.videoEl.value ||
            stream !== s.stream
        )
            return;
        sub.playbackError = formatRpcError(
            error,
            'Camera playback could not start.'
        );
        sub.error.value = sub.playbackError;
    });
}

function bindAll(s: Session) {
    for (const sub of s.subs) bindVideo(s, sub);
}

function teardown(s: Session) {
    s.connectionGuard.bump();
    if (s.reconnectTimer) clearTimeout(s.reconnectTimer);
    s.reconnectTimer = null;
    s.mediaCleanup?.();
    s.mediaCleanup = null;
    stopDiagnostics(s);
    if (s.connectTimer) {
        clearTimeout(s.connectTimer);
        s.connectTimer = null;
    }
    if (s.pc) {
        if (s.pc.getTransceivers) {
            for (const t of s.pc.getTransceivers()) {
                if (t.stop) t.stop();
            }
        }
        for (const sender of s.pc.getSenders()) {
            if (sender.track) sender.track.stop();
        }
        s.pc.ontrack = null;
        s.pc.onconnectionstatechange = null;
        s.pc.onicecandidate = null;
        s.pc.onicegatheringstatechange = null;
        const closing = s.pc;
        setTimeout(() => closing.close(), 500);
        s.pc = null;
    }
    for (const sub of s.subs) {
        sub.bindingGuard.bump();
        sub.playbackError = null;
        if (sub.videoEl.value) sub.videoEl.value.srcObject = null;
    }
    s.stream = null;
    s.live = false;
}

function releaseDeviceSession(s: Session, sessionId: string) {
    callFm(s.shellyID, 'Camera.Streamer.StopStream', {
        session_id: sessionId
    }).catch((error: unknown) => {
        console.error('[camera] Stream session cleanup failed', {
            shellyID: s.shellyID,
            detail: rpcErrorMessage(error)
        });
    });
}

function stopDeviceSession(s: Session) {
    const id = s.sessionId;
    if (!id) return;
    s.sessionId = null;
    if (lastSession.get(s.shellyID) === id) lastSession.delete(s.shellyID);
    releaseDeviceSession(s, id);
}

function isCurrentConnection(s: Session, token: number) {
    return (
        !s.connectionGuard.isStale(token) &&
        !s.stopped &&
        !s.pausedForHidden &&
        s.subs.size > 0
    );
}

function failConnection(s: Session, token: number, error: unknown) {
    if (!isCurrentConnection(s, token)) return;
    stopDeviceSession(s);
    teardown(s);
    if (s.reconnectCount >= MAX_RECONNECTS) {
        s.busy = false;
        s.err = busyMessage(rpcErrorMessage(error, ''));
        fanout(s);
        return;
    }
    s.reconnectCount++;
    s.busy = true;
    fanout(s);
    const retryToken = s.connectionGuard.current();
    s.reconnectTimer = setTimeout(() => {
        s.reconnectTimer = null;
        if (isCurrentConnection(s, retryToken))
            void initConnection(s, s.streamId);
    }, RECONNECT_DELAY);
}

interface StreamOffer {
    session_id: string;
    sdp: string;
    candidates?: {
        candidate: string;
        sdp_mid?: string;
        sdp_m_line_index?: number;
    }[];
}

function offerSdp(raw: string): string {
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed &&
            typeof parsed === 'object' &&
            'sdp' in parsed &&
            typeof parsed.sdp === 'string'
            ? parsed.sdp
            : raw;
    } catch {
        return raw;
    }
}

function bindRemoteVideo(
    s: Session,
    options: {
        pc: RTCPeerConnection;
        token: number;
        track: MediaStreamTrack;
        stream: MediaStream;
    }
) {
    const {pc, token, track, stream} = options;
    if (!isCurrentConnection(s, token) || s.pc !== pc) return;
    s.mediaCleanup?.();
    s.stream = stream;
    bindAll(s);
    const updateReady = () => {
        if (!isCurrentConnection(s, token) || s.pc !== pc) return;
        const ready =
            pc.connectionState === 'connected' &&
            !track.muted &&
            track.readyState === 'live';
        s.live = ready;
        if (ready) {
            s.busy = false;
            s.reconnectCount = 0;
            if (s.connectTimer) clearTimeout(s.connectTimer);
            s.connectTimer = null;
        } else {
            s.busy = true;
            if (!s.connectTimer)
                s.connectTimer = setTimeout(
                    () =>
                        failConnection(
                            s,
                            token,
                            new Error('Camera stream media timed out')
                        ),
                    CONNECTION_TIMEOUT
                );
        }
        fanout(s);
    };
    const ended = () =>
        failConnection(s, token, new Error('Camera video track ended'));
    track.addEventListener('unmute', updateReady);
    track.addEventListener('mute', updateReady);
    track.addEventListener('ended', ended);
    s.mediaCleanup = () => {
        track.removeEventListener('unmute', updateReady);
        track.removeEventListener('mute', updateReady);
        track.removeEventListener('ended', ended);
    };
    pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed')
            failConnection(
                s,
                token,
                new Error('Camera stream connection failed')
            );
        else updateReady();
    };
    updateReady();
}

async function sendStreamAnswer(
    s: Session,
    options: {pc: RTCPeerConnection; token: number; sessionId: string}
) {
    const {pc, token, sessionId} = options;
    if (!isCurrentConnection(s, token) || s.pc !== pc) return;
    try {
        await callFm(s.shellyID, 'Camera.Streamer.Answer', {
            session_id: sessionId,
            sdp: pc.localDescription?.sdp,
            candidates: [],
            end_of_candidates: true
        });
    } catch (error: unknown) {
        failConnection(s, token, error);
    }
}

async function initConnection(s: Session, streamId: number) {
    if (s.stopped || s.pausedForHidden || !s.subs.size) return;
    const token = s.connectionGuard.bump();
    s.busy = true;
    s.err = null;
    fanout(s);
    s.connectTimer = setTimeout(
        () =>
            failConnection(
                s,
                token,
                new Error('Camera stream connection timed out')
            ),
        CONNECTION_TIMEOUT
    );
    try {
        const offer = await callFm<StreamOffer>(
            s.shellyID,
            'Camera.Streamer.Offer',
            {
                ice_servers: FORMATTED_SERVERS,
                stream_id: streamId
            }
        );
        if (!isCurrentConnection(s, token)) {
            if (offer?.session_id) releaseDeviceSession(s, offer.session_id);
            return;
        }
        s.sessionId = offer?.session_id ?? null;
        if (s.sessionId) lastSession.set(s.shellyID, s.sessionId);
        if (!offer?.sdp || !s.sessionId)
            throw new Error('Device did not return an SDP offer and session');
        const sessionId = s.sessionId;
        const pc = new RTCPeerConnection({
            bundlePolicy: 'max-bundle',
            iceServers: ICE_SERVERS
        });
        s.pc = pc;
        pc.ontrack = (event) => {
            if (!isCurrentConnection(s, token) || s.pc !== pc) return;
            if (event.track.kind === 'video')
                bindRemoteVideo(s, {
                    pc,
                    token,
                    track: event.track,
                    stream: event.streams?.[0] ?? new MediaStream([event.track])
                });
            else if (
                event.track.kind === 'audio' &&
                s.stream &&
                !s.stream.getAudioTracks().length
            )
                s.stream.addTrack(event.track);
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'failed')
                failConnection(
                    s,
                    token,
                    new Error('Camera stream connection failed')
                );
        };
        await pc.setRemoteDescription({
            type: 'offer',
            sdp: offerSdp(offer.sdp)
        });
        if (!isCurrentConnection(s, token)) return;
        for (const candidate of offer.candidates ?? []) {
            await pc.addIceCandidate(
                new RTCIceCandidate({
                    candidate: candidate.candidate,
                    sdpMid: candidate.sdp_mid,
                    sdpMLineIndex: candidate.sdp_m_line_index
                })
            );
            if (!isCurrentConnection(s, token)) return;
        }
        const answer = await pc.createAnswer();
        if (!isCurrentConnection(s, token)) return;
        await pc.setLocalDescription(answer);
        if (!isCurrentConnection(s, token)) return;
        let answerSent = false;
        const answerWhenGathered = () => {
            if (
                answerSent ||
                pc.iceGatheringState !== 'complete' ||
                !isCurrentConnection(s, token)
            )
                return;
            answerSent = true;
            void sendStreamAnswer(s, {pc, token, sessionId});
        };
        pc.onicegatheringstatechange = answerWhenGathered;
        answerWhenGathered();
        if (!s.stream) {
            const track = pc
                .getReceivers()
                .find((receiver) => receiver.track?.kind === 'video')?.track;
            if (track)
                bindRemoteVideo(s, {
                    pc,
                    token,
                    track,
                    stream: new MediaStream([track])
                });
        }
    } catch (error: unknown) {
        failConnection(s, token, error);
    }
}

function startSession(s: Session, streamId: number) {
    if (s.live) {
        bindAll(s);
        return;
    }
    if (s.busy) return;
    s.stopped = false;
    s.reconnectCount = 0;
    s.streamId = streamId;
    if (typeof document !== 'undefined' && document.hidden) {
        s.pausedForHidden = true;
        return;
    }
    s.pausedForHidden = false;
    void initConnection(s, streamId);
}

function stopSession(s: Session) {
    s.stopped = true;
    stopDeviceSession(s);
    teardown(s);
    s.busy = false;
    s.err = null;
    fanout(s);
}

function handleVisibility() {
    for (const s of sessions.values()) {
        if (document.hidden) {
            if (!s.stopped && s.subs.size) {
                s.pausedForHidden = true;
                stopSession(s);
            }
        } else if (s.pausedForHidden && s.subs.size) {
            s.pausedForHidden = false;
            startSession(s, s.streamId);
        }
    }
}

// Free the slot on page unload; keepalive survives it and carries auth.
function beaconStop(shellyID: string, sessionId: string) {
    const token = readDevModeToken() || sessionStorage.getItem('access_token');
    fetch(
        `${FLEET_MANAGER_HTTP}/api/device-proxy/${encodeURIComponent(shellyID)}/camera/streamer/stop`,
        {
            method: 'POST',
            keepalive: true,
            headers: {
                'Content-Type': 'application/json',
                ...(token ? {Authorization: `Bearer ${token}`} : {})
            },
            body: JSON.stringify({session_id: sessionId})
        }
    ).catch(() => {});
}

function releaseAllOnUnload() {
    for (const [shellyID, sessionId] of lastSession) {
        beaconStop(shellyID, sessionId);
    }
}

let listenersBound = false;
function ensureGlobalListeners() {
    if (listenersBound || typeof document === 'undefined') return;
    listenersBound = true;
    document.addEventListener('visibilitychange', handleVisibility);
    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', releaseAllOnUnload);
    }
}

// One instance per view; joins the shared per-camera session.
export function useWebRtcStream(shellyID: Ref<string | undefined>) {
    ensureGlobalListeners();

    const streaming = ref(false);
    const connecting = ref(false);
    const error = ref<string | null>(null);
    const videoEl = ref<HTMLVideoElement | null>(null);
    const diagnosticsEnabled = ref(false);
    const diagnostics = ref<StreamDiagnostics | null>(null);
    const diagnosticsError = ref<string | null>(null);
    const sub: Subscriber = {
        streaming,
        connecting,
        error,
        videoEl,
        diagnosticsEnabled,
        diagnostics,
        diagnosticsError,
        playbackError: null,
        bindingGuard: createStaleGuard()
    };
    let joined: Session | null = null;

    watch(
        diagnosticsEnabled,
        () => {
            diagnostics.value = null;
            diagnosticsError.value = null;
            if (joined) updateDiagnostics(joined);
        },
        {flush: 'sync'}
    );

    // Bind the video if it mounts after the shared stream is already live.
    watch(videoEl, (el) => {
        sub.bindingGuard.bump();
        sub.playbackError = null;
        if (el && joined?.stream) bindVideo(joined, sub);
    });

    function start(streamId = 0) {
        const id = shellyID.value;
        if (!id) return;
        const s = getSession(id);
        if (joined && joined !== s) release();
        if (joined !== s) {
            s.subs.add(sub);
            joined = s;
            streaming.value = s.live;
            connecting.value = s.busy;
            error.value = s.err;
            bindVideo(s, sub);
        }
        startSession(s, streamId);
        updateDiagnostics(s);
    }

    function release() {
        if (!joined) return;
        const s = joined;
        s.subs.delete(sub);
        sub.bindingGuard.bump();
        sub.playbackError = null;
        diagnostics.value = null;
        diagnosticsError.value = null;
        updateDiagnostics(s);
        if (videoEl.value) videoEl.value.srcObject = null;
        streaming.value = false;
        connecting.value = false;
        error.value = null;
        // Last viewer gone: free the device slot now.
        if (s.subs.size === 0) {
            stopSession(s);
            sessions.delete(s.shellyID);
            lastSession.delete(s.shellyID);
        }
        joined = null;
    }

    function stop() {
        release();
    }

    async function changeStream(streamId: number) {
        const s = joined;
        if (!s?.sessionId) return;
        const token = s.connectionGuard.current();
        s.streamId = streamId;
        stopDiagnostics(s);
        updateDiagnostics(s);
        try {
            await callFm(s.shellyID, 'Camera.Streamer.SetStreamSource', {
                session_id: s.sessionId,
                stream_id: streamId
            });
        } catch (error: unknown) {
            if (!isCurrentConnection(s, token)) return;
            s.err = formatRpcError(error, 'Failed to switch camera stream.');
            fanout(s);
        }
    }

    watch(
        shellyID,
        (id) => {
            if (joined && id !== joined.shellyID) release();
        },
        {flush: 'sync'}
    );

    onUnmounted(() => release());

    return {
        streaming,
        connecting,
        error,
        videoEl,
        start,
        stop,
        changeStream,
        diagnosticsEnabled,
        diagnostics,
        diagnosticsError
    };
}
