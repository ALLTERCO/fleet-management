<template>
    <div class="et-camera">
        <!-- Status badges -->
        <div class="et-camera__badges">
            <span v-if="isArmed" class="et-camera__badge et-camera__badge--armed">
                <i class="fas fa-shield-halved" /> Armed
            </span>
            <span v-else class="et-camera__badge et-camera__badge--disarmed">
                <i class="fas fa-shield" /> Disarmed
            </span>
            <span v-if="isPrivacy" class="et-camera__badge et-camera__badge--privacy">
                <i class="fas fa-eye-slash" /> Privacy
            </span>
            <span v-if="status?.motion" class="et-camera__badge et-camera__badge--motion">
                <i class="fas fa-person-walking" /> Motion
            </span>
            <span v-if="isRecording" class="et-camera__badge et-camera__badge--recording">
                <i class="fas fa-circle" /> Recording
            </span>
            <span v-if="status?.streamer && status.streamer !== 'running'" class="et-camera__badge et-camera__badge--privacy">
                <i class="fas fa-video-slash" /> Streamer: {{ status.streamer }}
            </span>
            <span v-for="err in streamerErrors" :key="err" class="et-camera__badge et-camera__badge--recording">
                <i class="fas fa-triangle-exclamation" /> {{ err }}
            </span>
        </div>

        <!-- Primary controls -->
        <div v-if="canExecute" class="et-camera__controls">
            <button
                class="et-camera__ctrl-btn"
                :class="isArmed && 'et-camera__ctrl-btn--active'"
                :disabled="!armStateKnown"
                @click="emit('toggle-arm', !isArmed)"
            >
                <i :class="isArmed ? 'fas fa-shield-halved' : 'fas fa-shield'" />
                <span>{{ isArmed ? 'Disarm' : 'Arm' }}</span>
            </button>
            <button
                class="et-camera__ctrl-btn"
                :class="isPrivacy && 'et-camera__ctrl-btn--warn'"
                :disabled="!privacyStateKnown"
                @click="emit('toggle-privacy', !isPrivacy)"
            >
                <i :class="isPrivacy ? 'fas fa-eye' : 'fas fa-eye-slash'" />
                <span>{{ isPrivacy ? 'Show' : 'Privacy' }}</span>
            </button>
            <button class="et-camera__ctrl-btn" :disabled="capturing" @click="captureSnapshot">
                <i :class="capturing ? 'fas fa-spinner fa-spin' : 'fas fa-camera'" />
                <span>Capture</span>
            </button>
            <button
                class="et-camera__ctrl-btn"
                :class="isRecording && 'et-camera__ctrl-btn--rec'"
                @click="toggleRecording"
            >
                <i :class="isRecording ? 'fas fa-stop' : 'fas fa-circle'" />
                <span>{{ isRecording ? 'Stop Rec' : 'Record' }}</span>
            </button>
        </div>

        <!-- Snapshot preview -->
        <div v-if="snapshotUrl" class="et-camera__snapshot">
            <div class="et-camera__section-header">
                <i class="fas fa-image" /> Snapshot
                <button class="et-camera__snapshot-close" @click="closeSnapshot">
                    <i class="fas fa-xmark" />
                </button>
            </div>
            <img :src="snapshotUrl" class="et-camera__snapshot-img" alt="Camera snapshot" />
        </div>

        <!-- Live View (WebRTC stream) -->
        <div class="et-camera__live">
            <div class="et-camera__section-header">
                <i class="fas fa-video" /> Live View
                <span v-if="webrtc.streaming.value" class="et-camera__live-badge">LIVE</span>
                <Button type="blue-hollow" size="sm" class="ml-auto shrink-0"
                    :aria-label="webrtc.diagnosticsEnabled.value ? 'Hide stream statistics' : 'Show stream statistics'"
                    :aria-pressed="webrtc.diagnosticsEnabled.value" :aria-controls="statisticsId"
                    @click="webrtc.diagnosticsEnabled.value = !webrtc.diagnosticsEnabled.value">
                    Stats
                </Button>
            </div>
            <!-- Video area — always visible as a viewfinder -->
            <div class="et-camera__viewfinder" :class="webrtc.streaming.value && 'et-camera__viewfinder--active'">
                <video
                    ref="videoEl"
                    class="et-camera__video"
                    :class="!webrtc.streaming.value && 'et-camera__video--idle'"
                    playsinline autoplay muted
                />
                <!-- Idle overlay (camera icon + start buttons) -->
                <div v-if="!webrtc.streaming.value && !webrtc.connecting.value" class="et-camera__idle-overlay">
                    <i class="fas fa-video et-camera__idle-icon" />
                    <span class="et-camera__idle-text">Camera Preview</span>
                    <div class="et-camera__start-btns">
                        <button v-for="s in streams" :key="s.id" class="et-camera__start-btn" @click="startStream(Number(s.id))">
                            <i class="fas fa-play" /> {{ s.resolution }}
                        </button>
                        <button v-if="!streams.length" class="et-camera__start-btn" @click="startStream(0)">
                            <i class="fas fa-play" /> Start Stream
                        </button>
                    </div>
                </div>
                <!-- Connecting overlay -->
                <div v-if="webrtc.connecting.value" class="et-camera__idle-overlay">
                    <i class="fas fa-spinner fa-spin et-camera__idle-icon" />
                    <span class="et-camera__connecting-text">Connecting to stream...</span>
                    <button class="et-camera__start-btn" @click="webrtc.stop()">
                        <i class="fas fa-xmark" /> Cancel
                    </button>
                </div>
                <!-- Stream controls overlay (visible when streaming, shown on hover) -->
                <div v-if="webrtc.streaming.value" class="et-camera__stream-overlay">
                    <div class="et-camera__stream-info">
                        <span class="et-camera__live-dot" /> Stream #{{ activeStreamId }}
                    </div>
                    <div class="et-camera__stream-actions">
                        <div v-if="streams.length > 1" class="et-camera__quality-bar">
                            <button
                                v-for="s in streams" :key="s.id"
                                class="et-camera__quality-btn"
                                :class="activeStreamId === Number(s.id) && 'et-camera__quality-btn--active'"
                                @click="switchStream(Number(s.id))"
                            >
                                {{ s.resolution }}
                            </button>
                        </div>
                        <button class="et-camera__stop-btn" @click="webrtc.stop()">
                            <i class="fas fa-stop" /> Stop
                        </button>
                    </div>
                </div>
            </div>
            <section v-if="webrtc.diagnosticsEnabled.value" :id="statisticsId"
                class="et-camera__section" aria-label="Stream statistics">
                <p v-if="webrtc.diagnosticsError.value" role="status">{{ webrtc.diagnosticsError.value }}</p>
                <p v-else-if="!webrtc.diagnostics.value" role="status">Waiting for stream statistics</p>
                <template v-else>
                    <h4 class="et-camera__section-header">Playback</h4>
                    <dl class="et-camera__stats grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">
                        <dt>Codec / resolution</dt><dd>{{ webrtc.diagnostics.value.codec ?? 'Unavailable' }} / {{ webrtc.diagnostics.value.width ?? '?' }} × {{ webrtc.diagnostics.value.height ?? '?' }}</dd>
                        <dt>Decoded frame rate</dt><dd>{{ statisticValue(webrtc.diagnostics.value.fps, {unit: 'fps'}) }}</dd>
                        <dt>Rendered frame rate</dt><dd>{{ statisticValue(webrtc.diagnostics.value.renderedFps, {unit: 'fps'}) }}</dd>
                        <dt>Jitter-buffer delay</dt><dd>{{ statisticValue(webrtc.diagnostics.value.jitterBufferMs, {unit: 'ms'}) }}</dd>
                        <dt>Decode time per frame</dt><dd>{{ statisticValue(webrtc.diagnostics.value.decodeMs, {unit: 'ms'}) }}</dd>
                    </dl>
                    <h4 class="et-camera__section-header">Network</h4>
                    <dl class="et-camera__stats grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">
                        <dt>Receive bitrate</dt><dd>{{ statisticValue(webrtc.diagnostics.value.bitrateKbps, {unit: 'kbps', digits: 0}) }}</dd>
                        <dt>Round-trip time / jitter</dt><dd>{{ statisticValue(webrtc.diagnostics.value.rttMs, {unit: 'ms'}) }} / {{ statisticValue(webrtc.diagnostics.value.jitterMs, {unit: 'ms'}) }}</dd>
                        <dt>Selected route</dt><dd>{{ webrtc.diagnostics.value.localCandidateType ?? '?' }} / {{ webrtc.diagnostics.value.localProtocol ?? '?' }} → {{ webrtc.diagnostics.value.remoteCandidateType ?? '?' }} / {{ webrtc.diagnostics.value.remoteProtocol ?? '?' }}</dd>
                    </dl>
                    <h4 class="et-camera__section-header">Session <span class="et-camera__stats-note">(this connection)</span></h4>
                    <dl class="et-camera__stats grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1">
                        <dt>Connection / stream</dt><dd>{{ webrtc.diagnostics.value.connection }} / #{{ webrtc.diagnostics.value.streamId }}</dd>
                        <dt>Freezes / frozen time</dt><dd>{{ webrtc.diagnostics.value.freezeCount ?? 'Unavailable' }} / {{ statisticValue(webrtc.diagnostics.value.freezeDurationSeconds, {unit: 's'}) }}</dd>
                        <dt>Dropped frames / lost packets</dt><dd>{{ webrtc.diagnostics.value.framesDropped ?? 'Unavailable' }} / {{ webrtc.diagnostics.value.packetsLost ?? 'Unavailable' }}</dd>
                    </dl>
                </template>
            </section>
            <div v-if="webrtc.error.value" class="et-camera__error-msg">
                <i class="fas fa-triangle-exclamation" /> <span>{{ webrtc.error.value }}</span>
            </div>
        </div>

        <div v-if="settings?.name !== undefined" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-gear" /> Camera name</div>
            <input v-if="canExecute" class="et-camera__select" aria-label="Camera name" :value="settings.name"
                @change="(e: Event) => setCameraConfig({name: (e.target as HTMLInputElement).value})" />
            <span v-else>{{ settings.name }}</span>
        </div>

        <!-- Video Settings (editable) -->
        <div v-if="videoConfig && canExecute" class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-sliders" /> Video Settings
            </div>
            <HorizontalSlider :value="videoConfig.brightness ?? 50" :min="0" :max="100" @change="(v: number) => setVideoSetting('brightness', v)">
                <template #title>Brightness ({{ videoConfig.brightness ?? 50 }})</template>
            </HorizontalSlider>
            <HorizontalSlider :value="videoConfig.contrast ?? 50" :min="0" :max="100" @change="(v: number) => setVideoSetting('contrast', v)">
                <template #title>Contrast ({{ videoConfig.contrast ?? 50 }})</template>
            </HorizontalSlider>
            <HorizontalSlider :value="videoConfig.saturation ?? 50" :min="0" :max="100" @change="(v: number) => setVideoSetting('saturation', v)">
                <template #title>Saturation ({{ videoConfig.saturation ?? 50 }})</template>
            </HorizontalSlider>
            <HorizontalSlider :value="videoConfig.sharpness ?? 50" :min="0" :max="100" @change="(v: number) => setVideoSetting('sharpness', v)">
                <template #title>Sharpness ({{ videoConfig.sharpness ?? 50 }})</template>
            </HorizontalSlider>
            <HorizontalSlider :value="videoConfig.tint ?? 0" :min="-256" :max="256" @change="(v: number) => setVideoSetting('tint', v)">
                <template #title>Tint ({{ videoConfig.tint ?? 0 }})</template>
            </HorizontalSlider>
            <HorizontalSlider :value="videoConfig.temperature ?? 0" :min="-256" :max="256" @change="(v: number) => setVideoSetting('temperature', v)">
                <template #title>Color Temp ({{ videoConfig.temperature ?? 0 }})</template>
            </HorizontalSlider>
            <div v-if="videoConfig.antiflicker != null" class="et-camera__toggle-row">
                <span class="et-camera__toggle-label">Anti-flicker</span>
                <select class="et-camera__select" aria-label="Anti-flicker" :value="videoConfig.antiflicker"
                    @change="(e: Event) => setVideoSetting('antiflicker', (e.target as HTMLSelectElement).value)">
                    <option value="50Hz">50 Hz</option><option value="60Hz">60 Hz</option>
                </select>
            </div>
            <div class="et-camera__toggle-row">
                <span class="et-camera__toggle-label">Flip</span>
                <button class="et-camera__toggle-btn" :class="videoConfig.flip && 'et-camera__toggle-btn--on'" @click="setVideoSetting('flip', !videoConfig.flip)">
                    {{ videoConfig.flip ? 'ON' : 'OFF' }}
                </button>
                <span class="et-camera__toggle-label">Mirror</span>
                <button class="et-camera__toggle-btn" :class="videoConfig.mirror && 'et-camera__toggle-btn--on'" @click="setVideoSetting('mirror', !videoConfig.mirror)">
                    {{ videoConfig.mirror ? 'ON' : 'OFF' }}
                </button>
                <template v-if="ledConfig">
                    <span class="et-camera__toggle-label">Status LED</span>
                    <button class="et-camera__toggle-btn" :class="ledConfig.enable && 'et-camera__toggle-btn--on'" @click="setCameraConfig({led: {enable: !ledConfig.enable}})">
                        {{ ledConfig.enable ? 'ON' : 'OFF' }}
                    </button>
                </template>
            </div>
        </div>
        <!-- Video Settings (read-only when no execute permission) -->
        <div v-else-if="videoConfig" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-sliders" /> Video</div>
            <div class="et-camera__kv-grid">
                <div class="et-camera__kv"><span>Brightness</span><span>{{ videoConfig.brightness }}</span></div>
                <div class="et-camera__kv"><span>Contrast</span><span>{{ videoConfig.contrast }}</span></div>
                <div class="et-camera__kv"><span>Saturation</span><span>{{ videoConfig.saturation }}</span></div>
                <div class="et-camera__kv"><span>Sharpness</span><span>{{ videoConfig.sharpness }}</span></div>
                <div class="et-camera__kv"><span>Flip / Mirror</span><span>{{ videoConfig.flip ? 'Yes' : 'No' }} / {{ videoConfig.mirror ? 'Yes' : 'No' }}</span></div>
            </div>
        </div>

        <!-- Audio Settings (editable) -->
        <div v-if="audioConfig && canExecute" class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-volume-high" /> Audio
                <button class="et-camera__toggle-btn et-camera__trailing" :class="audioConfig.input?.enable && 'et-camera__toggle-btn--on'" @click="setCameraConfig({audio: {input: {enable: !audioConfig.input?.enable}}})">
                    {{ audioConfig.input?.enable ? 'ON' : 'OFF' }}
                </button>
            </div>
            <HorizontalSlider
                v-if="audioConfig.output?.volume != null"
                :value="audioConfig.output.volume"
                :min="0" :max="100"
                @change="(v: number) => setCameraConfig({audio: {output: {volume: v}}})"
            >
                <template #title>Volume ({{ audioConfig.output.volume }}%)</template>
            </HorizontalSlider>
        </div>
        <div v-else-if="audioConfig" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-volume-high" /> Audio</div>
            <div class="et-camera__kv-grid">
                <div class="et-camera__kv"><span>Enabled</span><span>{{ audioConfig.input?.enable ? 'Yes' : 'No' }}</span></div>
                <div v-if="audioConfig.output?.volume != null" class="et-camera__kv"><span>Volume</span><span>{{ audioConfig.output.volume }}%</span></div>
            </div>
        </div>

        <div v-if="rtspConfig || soundsConfig" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-gear" /> Camera services</div>
            <div v-if="typeof rtspConfig?.enable === 'boolean'" class="et-camera__toggle-row">
                <span class="et-camera__toggle-label">RTSP server</span>
                <button v-if="canExecute" class="et-camera__toggle-btn" aria-label="RTSP server" :class="rtspConfig.enable && 'et-camera__toggle-btn--on'"
                    @click="setCameraConfig({rtsp: {enable: !rtspConfig.enable}})">{{ rtspConfig.enable ? 'ON' : 'OFF' }}</button>
                <span v-else>{{ rtspConfig.enable ? 'ON' : 'OFF' }}</span>
            </div>
            <div v-if="typeof soundsConfig?.enable === 'boolean'" class="et-camera__toggle-row">
                <span class="et-camera__toggle-label">Event sounds</span>
                <button v-if="canExecute" class="et-camera__toggle-btn" aria-label="Event sounds" :class="soundsConfig.enable && 'et-camera__toggle-btn--on'"
                    @click="setCameraConfig({sounds: {enable: !soundsConfig.enable}})">{{ soundsConfig.enable ? 'ON' : 'OFF' }}</button>
                <span v-else>{{ soundsConfig.enable ? 'ON' : 'OFF' }}</span>
            </div>
        </div>

        <div v-if="canExecute && supportsPlaySound" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-volume-high" /> Play sound</div>
            <select v-model="soundSource" class="et-camera__select" aria-label="Sound source">
                <option value="sound">Built-in sound</option><option value="file">SD card Opus file</option>
            </select>
            <select v-if="soundSource === 'sound'" v-model="selectedSound" class="et-camera__select" aria-label="Built-in sound">
                <option value="alert">Alert</option><option value="ding-dong">Doorbell</option><option value="notification">Notification</option>
            </select>
            <input v-else v-model="soundFile" class="et-camera__select" aria-label="Opus file" placeholder="audio/doorbell.opus" />
            <button class="et-camera__ctrl-btn" aria-label="Play sound"
                :disabled="playingSound || isPrivacy || soundsConfig?.enable !== true || (soundSource === 'file' && !soundFile)" @click="playSound">
                {{ playingSound ? 'Playing...' : 'Play' }}
            </button>
            <span v-if="soundsConfig?.enable !== true" class="et-camera__toggle-label">Enable event sounds to play a sound.</span>
        </div>

        <!-- Stream Configuration (editable) -->
        <div v-if="streams.length" class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-gear" /> Stream Config
                <span v-if="capabilities" class="et-camera__cap-badge">{{ capabilities.resolutions?.length ?? 0 }} resolutions</span>
            </div>
            <div v-for="s in streams" :key="s.id" class="et-camera__stream-config">
                <div class="et-camera__stream-config-header">
                    <span class="et-camera__stream-label">Stream #{{ s.id }}</span>
                    <span class="et-camera__stream-res">{{ s.resolution }} · {{ formatBitrate(s.bitrate) }}</span>
                </div>
                <select
                    v-if="canExecute && capabilities?.resolutions?.length"
                    class="et-camera__select"
                    :value="s.resolution"
                    @change="(e: Event) => saveStreamConfig(s.id, {resolution: (e.target as HTMLSelectElement).value})"
                >
                    <option v-for="r in capabilities.resolutions" :key="r" :value="r">{{ r }}</option>
                </select>
                <HorizontalSlider
                    v-if="canExecute && capabilities"
                    :value="s.bitrate"
                    :min="capabilities.bitrate_range?.[0] ?? 512"
                    :max="capabilities.bitrate_range?.[1] ?? 4096"
                    @change="(v: number) => saveStreamConfig(s.id, {bitrate: v})"
                >
                    <template #title>Bitrate ({{ s.bitrate }} Kbps)</template>
                </HorizontalSlider>
            </div>
            <div v-if="streamConfigSaved" class="et-camera__saved-msg">
                <i class="fas fa-check" /> Saved — <template v-if="webrtc.streaming.value">
                    <button class="et-camera__restart-link" @click="restartStream">restart stream to apply</button>
                </template>
                <template v-else>takes effect on next stream start</template>
            </div>
        </div>

        <!-- Storage -->
        <div class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-sd-card" /> Storage
            </div>
            <div v-if="storageErrors.length" class="et-camera__error-msg">
                <i class="fas fa-triangle-exclamation" /> Storage: {{ storageErrors.join(', ') }}
            </div>
            <div v-if="storageStatus && !storageStatus.present" class="et-camera__storage-empty">
                <i class="fas fa-sd-card" /> <span>No card inserted</span>
            </div>
            <template v-if="storageStatus?.present">
                <div class="et-camera__kv-grid">
                    <div class="et-camera__kv"><span>Active</span><span>{{ storageStatus.active ? 'Yes' : 'No' }}</span></div>
                    <div v-if="storageStatus.fs_size > 0" class="et-camera__kv">
                        <span>Free Space</span><span>{{ formatBytes(storageStatus.fs_free) }} / {{ formatBytes(storageStatus.fs_size) }}</span>
                    </div>
                </div>
                <div v-if="canExecute" class="et-camera__storage-actions">
                    <button class="et-camera__ctrl-btn" :disabled="storageLoading" @click="storageAction('Storage.Eject')">
                        <i class="fas fa-eject" /> Eject
                    </button>
                    <button class="et-camera__ctrl-btn et-camera__ctrl-btn--danger" :disabled="storageLoading" @click="confirmFormat">
                        <i class="fas fa-eraser" /> Format
                    </button>
                </div>
            </template>
            <!-- NFS config -->
            <div v-if="canExecute" class="et-camera__nfs">
                <div class="et-camera__nfs-header">
                    <i class="fas fa-network-wired" /> NFS Storage
                </div>
                <div class="et-camera__nfs-fields">
                    <input v-model="nfsHost" class="et-camera__input" placeholder="NFS Host (e.g. 192.168.1.100)" aria-label="NFS Host" />
                    <input v-model="nfsPath" class="et-camera__input" placeholder="NFS Path (e.g. /recordings)" aria-label="NFS Path" />
                    <button class="et-camera__ctrl-btn" :disabled="!nfsHost" @click="saveNfsConfig">
                        <i class="fas fa-save" /> Save NFS
                    </button>
                </div>
            </div>
            <!-- File listing -->
            <template v-if="storageStatus?.present && storageStatus?.active">
                <div class="et-camera__section-header et-camera__section-header--spaced">
                    <i class="fas fa-folder-open" /> Recordings
                    <button class="et-camera__cap-badge et-camera__refresh" aria-label="Refresh recordings" :disabled="filesLoading" @click="loadFiles()">
                        <i :class="filesLoading ? 'fas fa-spinner fa-spin' : 'fas fa-rotate'" />
                    </button>
                </div>
                <div v-if="storageFiles.length" class="et-camera__file-list">
                    <div v-for="file in storageFiles" :key="file.media_id" class="et-camera__file-row">
                        <span class="et-camera__file-name">{{ (file.type || 'clip') }} · {{ formatFileTs(file.ts) }}</span>
                        <span v-if="file.duration != null" class="et-camera__file-size">{{ file.duration }} sec</span>
                        <span v-if="file.trigger?.component" class="et-camera__file-size">{{ file.trigger.component }}</span>
                        <span v-if="file.size != null" class="et-camera__file-size">{{ formatBytes(file.size, 0) }}</span>
                        <button v-if="canExecute" class="et-camera__zone-del" @click="deleteFile(file.media_id)">
                            <i class="fas fa-trash" />
                        </button>
                    </div>
                </div>
                <div v-else-if="!filesLoading && filesLoaded" class="et-camera__storage-empty">
                    <span>No recordings</span>
                </div>
                <div v-if="filesLoaded && filesTotal != null" class="et-camera__toggle-row">
                    <span class="et-camera__toggle-label">{{ storageFiles.length ? filesOffset + 1 : 0 }}–{{ filesOffset + storageFiles.length }} of {{ filesTotal }}</span>
                    <button v-if="nextFilesOffset != null" class="et-camera__ctrl-btn" aria-label="Next recordings page" :disabled="filesLoading" @click="loadFiles(nextFilesOffset)">Next page</button>
                    <button v-if="filesOffset > 0" class="et-camera__ctrl-btn" :disabled="filesLoading" @click="loadFiles()">First page</button>
                </div>
            </template>
            <div v-if="storageError" class="et-camera__error-msg">
                <i class="fas fa-triangle-exclamation" /> {{ storageError }}
            </div>
        </div>

        <!-- Camera Zones (editable) -->
        <div v-if="cameraZones.length || canExecute" class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-vector-square" /> Zones
                <span v-if="capabilities" class="et-camera__cap-badge">max {{ capabilities.max_zones ?? '?' }}</span>
            </div>
            <div v-for="zone in cameraZones" :key="zone.id" class="et-camera__zone">
                <span class="et-camera__zone-dot" :style="{backgroundColor: zoneColor(zone.config?.color)}" />
                <input
                    v-if="canExecute"
                    class="et-camera__zone-input"
                    :value="zone.config?.name || ''"
                    placeholder="Zone name"
                    @change="(e: Event) => setZoneConfig(zone.id, {name: (e.target as HTMLInputElement).value})"
                />
                <span v-else class="et-camera__zone-name">{{ zone.config?.name || `Zone ${zone.id}` }}</span>
                <span v-if="zone.motion" class="et-camera__zone-motion"><i class="fas fa-person-walking" /></span>
                <button
                    v-if="canExecute"
                    class="et-camera__toggle-btn"
                    :class="zone.config?.enable !== false && 'et-camera__toggle-btn--on'"
                    @click="setZoneConfig(zone.id, {enable: zone.config?.enable === false})"
                >
                    {{ zone.config?.enable !== false ? 'On' : 'Off' }}
                </button>
                <button v-if="canExecute" class="et-camera__zone-del" @click="deleteZone(zone.id)">
                    <i class="fas fa-trash" />
                </button>
            </div>
            <div v-if="canExecute" class="et-camera__zone-add">
                <input v-model="newZoneName" class="et-camera__zone-input" placeholder="New zone name" />
                <button class="et-camera__ctrl-btn" :disabled="!newZoneName" @click="addZone">
                    <i class="fas fa-plus" /> Add Zone
                </button>
            </div>
            <div v-if="zoneError" class="et-camera__error-msg">
                <i class="fas fa-triangle-exclamation" /> {{ zoneError }}
            </div>
        </div>

        <!-- Night Vision / IR -->
        <div v-if="nightVisionConfig && canExecute" class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-moon" /> Night Vision
            </div>
            <div class="et-camera__nv-modes">
                <button
                    v-for="mode in nightVisionModes" :key="mode"
                    class="et-camera__nv-btn"
                    :class="nightVisionMode === mode && 'et-camera__nv-btn--active'"
                    @click="setNightVision(mode)"
                >
                    <i :class="mode === 'auto' ? 'fas fa-wand-magic-sparkles' : mode === 'on' ? 'fas fa-moon' : 'fas fa-sun'" />
                    {{ mode.charAt(0).toUpperCase() + mode.slice(1) }}
                </button>
            </div>
            <div v-if="legacyNightVision" class="et-camera__nv-modes">
                <button
                    v-for="p in NV_SENSITIVITY_PRESETS" :key="p.value"
                    class="et-camera__nv-btn"
                    :class="nightVisionConfig.sensitivity === p.value && 'et-camera__nv-btn--active'"
                    @click="setNightVisionSensitivity(p.value)"
                >
                    {{ p.label }} sensitivity
                </button>
            </div>
            <template v-if="modernNightVision">
                <HorizontalSlider v-if="typeof nightVisionConfig.sensitivity === 'number'" :value="nightVisionConfig.sensitivity" :min="0" :max="100"
                    @change="(v: number) => setCameraConfig({night_vision: {sensitivity: v}})">
                    <template #title>Day/night sensitivity ({{ nightVisionConfig.sensitivity }})</template>
                </HorizontalSlider>
                <HorizontalSlider v-if="typeof nightVisionConfig.light_threshold === 'number'" :value="nightVisionConfig.light_threshold" :min="0" :max="100"
                    @change="(v: number) => setCameraConfig({night_vision: {light_threshold: v}})">
                    <template #title>Light threshold ({{ nightVisionConfig.light_threshold }})</template>
                </HorizontalSlider>
                <div v-if="typeof nightVisionConfig.ir_leds === 'boolean'" class="et-camera__toggle-row">
                    <span class="et-camera__toggle-label">IR LEDs</span>
                    <button class="et-camera__toggle-btn" aria-label="IR LEDs" :class="nightVisionConfig.ir_leds && 'et-camera__toggle-btn--on'"
                        @click="setCameraConfig({night_vision: {ir_leds: !nightVisionConfig.ir_leds}})">{{ nightVisionConfig.ir_leds ? 'ON' : 'OFF' }}</button>
                </div>
            </template>
        </div>
        <div v-else-if="nightVisionConfig" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-moon" /> Night Vision</div>
            <div class="et-camera__kv-grid">
                <div class="et-camera__kv"><span>Mode</span><span>{{ nightVisionMode }}</span></div>
            </div>
        </div>

        <!-- Motion Detection -->
        <div v-if="motionConfig && canExecute" class="et-camera__section">
            <div class="et-camera__section-header">
                <i class="fas fa-person-walking" /> Motion Detection
                <button
                    v-if="typeof motionConfig.enable === 'boolean'"
                    class="et-camera__toggle-btn et-camera__trailing"
                    :class="motionConfig.enable !== false && 'et-camera__toggle-btn--on'"
                    @click="toggleMotionDetection(motionConfig.enable === false)"
                >
                    {{ motionConfig.enable !== false ? 'ON' : 'OFF' }}
                </button>
            </div>
            <div v-if="motionConfig.sensitivity != null && motionConfig.enable !== false" class="et-camera__nv-modes">
                <button
                    v-for="preset in motionSensitivityPresets" :key="preset"
                    class="et-camera__nv-btn"
                    :class="motionConfig.sensitivity === preset && 'et-camera__nv-btn--active'"
                    @click="setMotionSensitivity(preset)"
                >
                    {{ preset.replace('_', ' ') }}
                </button>
            </div>
            <div v-if="typeof motionConfig.recording?.enable === 'boolean'" class="et-camera__toggle-row">
                <span class="et-camera__toggle-label">Record on motion</span>
                <button class="et-camera__toggle-btn" aria-label="Motion recording" :class="motionConfig.recording.enable && 'et-camera__toggle-btn--on'"
                    @click="setCameraConfig({motion: {recording: {enable: !motionConfig.recording.enable}}})">{{ motionConfig.recording.enable ? 'ON' : 'OFF' }}</button>
            </div>
        </div>
        <div v-else-if="motionConfig" class="et-camera__section">
            <div class="et-camera__section-header"><i class="fas fa-person-walking" /> Motion Detection</div>
            <div class="et-camera__kv-grid">
                <div v-if="typeof motionConfig.enable === 'boolean'" class="et-camera__kv"><span>Enabled</span><span>{{ motionConfig.enable !== false ? 'Yes' : 'No' }}</span></div>
                <div v-if="motionConfig.sensitivity != null" class="et-camera__kv"><span>Sensitivity</span><span>{{ motionConfig.sensitivity }}</span></div>
            </div>
        </div>

        <!-- Config error (global) -->
        <div v-if="configError" class="et-camera__error-msg">
            <i class="fas fa-triangle-exclamation" /> {{ configError }}
        </div>
    </div>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, toRef, useId} from 'vue';

import Button from '@/components/core/Button.vue';
import HorizontalSlider from '@/components/core/HorizontalSlider.vue';
import {useWebRtcStream} from '@/composables/useWebRtcStream';
import apiClient from '@/helpers/axios';
import {formatRpcError} from '@/helpers/domainErrors';
import {formatBytes} from '@/helpers/format';
import {useDevicesStore} from '@/stores/devices';
import {sendRPC} from '@/tools/websocket';

import type {CameraStorageMedia} from '@api/camera';

const statisticsId = `camera-stream-statistics-${useId()}`;

const props = defineProps<{
    status: Record<string, any> | undefined;
    settings: Record<string, any> | undefined;
    canExecute: boolean;
    shellyID?: string;
    storageStatus?: Record<string, any>;
    cameraZones?: Array<{
        id: number;
        motion?: boolean;
        config?: Record<string, any>;
    }>;
}>();

const emit = defineEmits<{
    'toggle-arm': [boolean];
    'toggle-privacy': [boolean];
    capture: [];
    'start-recording': [];
    'stop-recording': [];
}>();

const deviceStore = useDevicesStore();

// -- WebRTC stream --
const shellyIDRef = toRef(props, 'shellyID');
const webrtc = useWebRtcStream(shellyIDRef as any);
const videoEl = webrtc.videoEl;

// -- State --
const configError = ref<string | null>(null);
const storageError = ref<string | null>(null);
const zoneError = ref<string | null>(null);
const storageLoading = ref(false);
const newZoneName = ref('');
const storageFiles = ref<CameraStorageMedia[]>([]);
const filesTotal = ref<number | null>(null);
const filesOffset = ref(0);
const filesRevision = ref<number | null>(null);
const nextFilesOffset = computed(() => {
    const next = filesOffset.value + storageFiles.value.length;
    return filesTotal.value !== null && storageFiles.value.length > 0 && next < filesTotal.value ? next : null;
});
const filesLoading = ref(false);
const filesLoaded = ref(false);
const capabilities = ref<Record<string, any> | null>(null);
const activeStreamId = ref(0);
const streamConfigSaved = ref(false);
const snapshotUrl = ref<string | null>(null);
let snapshotObjectUrl: string | null = null;
const capturing = ref(false);

const soundSource = ref<'sound' | 'file'>('sound');
const selectedSound = ref<'alert' | 'ding-dong' | 'notification'>('alert');
const soundFile = ref('');
const playingSound = ref(false);
const supportsPlaySound = computed(() => props.shellyID && deviceStore.devices[props.shellyID]?.methods?.includes('Camera.PlaySound'));

async function playSound() {
    if (!props.shellyID || !props.canExecute || !supportsPlaySound.value || isPrivacy.value || soundsConfig.value?.enable !== true || playingSound.value) return;
    configError.value = null;
    playingSound.value = true;
    try {
        const target = {shellyID: props.shellyID, id: props.status?.id ?? 0};
        await deviceStore.playCameraSound(soundSource.value === 'sound' ? {...target, sound: selectedSound.value} : {...target, file: soundFile.value});
    } catch (error: unknown) {
        configError.value = formatRpcError(error, 'Failed to play camera sound.');
    } finally {
        playingSound.value = false;
    }
}

const nfsHost = ref('');
const nfsPath = ref('');

// -- Computed --
const armStateKnown = computed(() => typeof props.status?.arm === 'boolean' || typeof props.settings?.arm === 'boolean');
const privacyStateKnown = computed(() => typeof props.status?.privacy === 'boolean' || typeof props.settings?.privacy === 'boolean');
const isArmed = computed(() => props.status?.arm ?? props.settings?.arm ?? false);
const isPrivacy = computed(() => props.status?.privacy ?? props.settings?.privacy ?? false);
// Status carries `recordings` (object keyed by rec_id), not a boolean `recording`.
const isRecording = computed(() => {
    const r = props.status?.recordings;
    return !!r && typeof r === 'object' && Object.keys(r).length > 0;
});
const streamerErrors = computed<string[]>(() =>
    Array.isArray(props.status?.errors) ? props.status.errors : []
);
const videoConfig = computed(() => props.settings?.video ?? null);
const audioConfig = computed(() => props.settings?.audio ?? null);
const storageStatus = computed(() => props.storageStatus ?? null);
const storageErrors = computed<string[]>(() =>
    Array.isArray(storageStatus.value?.errors) ? storageStatus.value.errors : []
);
const cameraZones = computed(() => props.cameraZones ?? []);

const nightVisionConfig = computed(() => props.settings?.night_vision ?? null);
const motionConfig = computed(() => props.settings?.motion ?? null);
const ledConfig = computed(() => props.settings?.led ?? null);

// Device motion presets (from Camera.SetConfig allowed values).
const motionSensitivityPresets = computed(() =>
    typeof motionConfig.value?.enable === 'boolean'
        ? ['very_low', 'low', 'medium', 'high', 'very_high']
        : ['low', 'medium', 'high']
);

const modernNightVision = computed(() => typeof nightVisionConfig.value?.mode === 'string');
const legacyNightVision = computed(() => !modernNightVision.value && typeof nightVisionConfig.value?.auto === 'boolean');
const nightVisionModes = computed(() => modernNightVision.value ? ['auto', 'day', 'night'] : legacyNightVision.value ? ['auto', 'on', 'off'] : []);
const nightVisionMode = computed(() => {
    const nv = nightVisionConfig.value;
    if (modernNightVision.value) return nv.mode;
    if (!legacyNightVision.value) return 'Unknown';
    return nv.auto ? 'auto' : nv.ir_leds ? 'on' : 'off';
});
const rtspConfig = computed(() => props.settings?.rtsp ?? null);
const soundsConfig = computed(() => props.settings?.sounds ?? null);

const streams = computed(() => {
    const s = props.settings?.streams;
    if (!s || typeof s !== 'object') return [];
    return Object.entries(s).map(([id, cfg]: [string, any]) => ({
        id,
        resolution: cfg.resolution ?? '—',
        bitrate: cfg.bitrate ?? 0
    }));
});

async function setCameraConfig(config: Record<string, any>) {
    if (!props.shellyID || !props.canExecute) return;
    configError.value = null;
    try {
        await sendRPC('FLEET_MANAGER', 'Camera.SetConfig', {
            shellyID: props.shellyID,
            id: props.status?.id ?? 0,
            config
        });
    } catch (e: any) {
        configError.value = e.message || 'Failed to update config';
    }
}

function setVideoSetting(key: string, value: any) {
    setCameraConfig({video: {[key]: value}});
}

// Tracked timers so unmount mid-action doesn't write to dead refs or kick off
// a webrtc.start against a torn-down peer connection.
let savedFlashTimer: ReturnType<typeof setTimeout> | undefined;
let restartTimer: ReturnType<typeof setTimeout> | undefined;

/** Save stream config with visual feedback */
async function saveStreamConfig(streamId: string, config: Record<string, any>) {
    await setCameraConfig({streams: {[streamId]: config}});
    if (!configError.value) {
        streamConfigSaved.value = true;
        if (savedFlashTimer !== undefined) clearTimeout(savedFlashTimer);
        savedFlashTimer = setTimeout(() => {
            streamConfigSaved.value = false;
            savedFlashTimer = undefined;
        }, 2000);
    }
}

/** Start a stream and track which one is active */
function startStream(streamId: number) {
    activeStreamId.value = streamId;
    webrtc.start(streamId);
}

/** Switch to a different stream quality while viewing */
function switchStream(streamId: number) {
    activeStreamId.value = streamId;
    webrtc.changeStream(streamId);
}

/** Restart stream to apply config changes */
function restartStream() {
    const id = activeStreamId.value;
    webrtc.stop();
    if (restartTimer !== undefined) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
        restartTimer = undefined;
        startStream(id);
    }, 500);
}

// -- Snapshot & Recording --

// Show the current live frame via FM's snapshot proxy. CaptureImage returns a
// cloud/SD media_id (not bytes); saving a still to storage is Phase 2.
async function captureSnapshot() {
    if (!props.shellyID || capturing.value) return;
    capturing.value = true;
    try {
        const res = await apiClient.get(
            `/api/device-proxy/${encodeURIComponent(props.shellyID)}/camera/${encodeURIComponent(props.status?.id ?? 0)}/snapshot`,
            {responseType: 'blob'}
        );
        closeSnapshot();
        snapshotObjectUrl = URL.createObjectURL(res.data);
        snapshotUrl.value = snapshotObjectUrl;
    } catch (e: any) {
        configError.value = e.message || 'Failed to capture snapshot';
    }
    capturing.value = false;
}

function closeSnapshot() {
    if (snapshotObjectUrl) {
        URL.revokeObjectURL(snapshotObjectUrl);
        snapshotObjectUrl = null;
    }
    snapshotUrl.value = null;
}

function toggleRecording() {
    if (isRecording.value) {
        emit('stop-recording');
    } else {
        emit('start-recording');
    }
}

function setNightVision(mode: string) {
    if (!nightVisionModes.value.includes(mode)) return;
    if (modernNightVision.value) {
        setCameraConfig({night_vision: {mode}});
    } else if (legacyNightVision.value) {
        if (mode === 'auto') setCameraConfig({night_vision: {auto: true}});
        else setCameraConfig({night_vision: {auto: false, ir_leds: mode === 'on'}});
    }
}

function setMotionSensitivity(sensitivity: string) {
    setCameraConfig({motion: {sensitivity}});
}

// Night-vision sensitivity presets = the device's day/night threshold tables
// (verified allowed values). Progressively fewer thresholds = higher sensitivity.
const NV_SENSITIVITY_PRESETS = [
    {label: 'Low', value: 'low:6000:1200,medium:3000:600,high:1500:300'},
    {label: 'Medium', value: 'medium:3000:600,high:1500:300'},
    {label: 'High', value: 'high:1500:300'}
];
function setNightVisionSensitivity(sensitivity: string) {
    setCameraConfig({night_vision: {sensitivity}});
}

function toggleMotionDetection(enable: boolean) {
    setCameraConfig({motion: {enable}});
}

async function setZoneConfig(zoneId: number, config: Record<string, any>) {
    if (!props.shellyID) return;
    zoneError.value = null;
    try {
        await sendRPC('FLEET_MANAGER', 'Camera.Zone.SetConfig', {
            shellyID: props.shellyID,
            id: zoneId,
            config
        });
    } catch (e: any) {
        zoneError.value = e.message || 'Failed to update zone';
    }
}

async function deleteZone(zoneId: number) {
    if (!props.shellyID) return;
    zoneError.value = null;
    try {
        await sendRPC('FLEET_MANAGER', 'Camera.DeleteZone', {
            shellyID: props.shellyID,
            id: props.status?.id ?? 0,
            zone_id: zoneId
        });
    } catch (e: any) {
        zoneError.value = e.message || 'Failed to delete zone';
    }
}

async function addZone() {
    if (!props.shellyID || !newZoneName.value) return;
    zoneError.value = null;
    try {
        await sendRPC('FLEET_MANAGER', 'Camera.AddZone', {
            shellyID: props.shellyID,
            id: props.status?.id ?? 0,
            enable: true,
            type: 'motion',
            coordinates: [0, 0, 0, 10000, 10000, 10000, 10000, 0],
            name: newZoneName.value
        });
        newZoneName.value = '';
    } catch (e: any) {
        zoneError.value = e.message || 'Failed to add zone';
    }
}

async function loadFiles(offset = 0) {
    if (!props.shellyID || filesLoading.value) return;
    const requestedDevice = props.shellyID;
    filesLoading.value = true;
    storageError.value = null;
    try {
        const result = await deviceStore.listCameraStorage({shellyID: requestedDevice, offset});
        if (requestedDevice !== props.shellyID) return;
        if (!Array.isArray(result?.items)) throw new Error('The camera returned an invalid recordings page.');
        if (offset > 0 && filesRevision.value !== null && result.rev !== filesRevision.value) {
            storageFiles.value = [];
            filesLoaded.value = false;
            filesTotal.value = null;
            filesOffset.value = 0;
            filesRevision.value = null;
            storageError.value = 'Recordings changed on the camera. Refresh to start again.';
            return;
        }
        const pageOffset = result.offset ?? offset;
        if (!Number.isInteger(pageOffset) || pageOffset !== offset) throw new Error('The camera returned an unexpected recordings offset.');
        storageFiles.value = result.items;
        filesOffset.value = pageOffset;
        filesTotal.value = Number.isInteger(result.total) && (result.total ?? -1) >= 0 ? result.total! : null;
        filesRevision.value = Number.isInteger(result.rev) ? result.rev! : null;
        filesLoaded.value = true;
    } catch (error: unknown) {
        if (requestedDevice === props.shellyID) storageError.value = formatRpcError(error, 'Failed to list files.');
    } finally {
        filesLoading.value = false;
    }
}

async function deleteFile(mediaId: string) {
    if (!props.shellyID) return;
    if (!window.confirm('Delete this recording?')) return;
    storageError.value = null;
    try {
        await sendRPC('FLEET_MANAGER', 'Camera.Storage.Delete', {
            shellyID: props.shellyID,
            media_id: mediaId
        });
        await loadFiles();
    } catch (e: any) {
        storageError.value = e.message || 'Failed to delete file';
    }
}

async function storageAction(method: 'Storage.Format' | 'Storage.Eject') {
    if (!props.shellyID) return;
    storageError.value = null;
    storageLoading.value = true;
    try {
        const rpcMethod =
            method === 'Storage.Format'
                ? 'Camera.Storage.Format'
                : 'Camera.Storage.Eject';
        await sendRPC('FLEET_MANAGER', rpcMethod, {shellyID: props.shellyID});
    } catch (e: any) {
        storageError.value = e.message || `${method} failed`;
    }
    storageLoading.value = false;
}

function confirmFormat() {
    if (confirm('Format storage? All recordings will be deleted.')) {
        storageAction('Storage.Format');
    }
}

async function saveNfsConfig() {
    if (!props.shellyID) return;
    storageError.value = null;
    try {
        await sendRPC('FLEET_MANAGER', 'Camera.Storage.SetConfig', {
            shellyID: props.shellyID,
            config: {
                nfs: {host: nfsHost.value || null, path: nfsPath.value || null}
            }
        });
    } catch (e: any) {
        storageError.value = e.message || 'Failed to save NFS config';
    }
}

onBeforeUnmount(() => {
    if (savedFlashTimer !== undefined) clearTimeout(savedFlashTimer);
    if (restartTimer !== undefined) clearTimeout(restartTimer);
    if (snapshotObjectUrl) URL.revokeObjectURL(snapshotObjectUrl);
});

onMounted(async () => {
    if (!props.shellyID) return;
    try {
        const caps = await sendRPC<Record<string, any>>(
            'FLEET_MANAGER',
            'Camera.GetCapabilities',
            {shellyID: props.shellyID, id: props.status?.id ?? 0}
        );
        capabilities.value = caps;
    } catch {
        // Non-critical — just won't have validation
    }

    try {
        const storageCfg = await sendRPC<{nfs?: {host?: string; path?: string}}>(
            'FLEET_MANAGER',
            'Camera.Storage.GetConfig',
            {shellyID: props.shellyID}
        );
        if (storageCfg?.nfs) {
            nfsHost.value = storageCfg.nfs.host || '';
            nfsPath.value = storageCfg.nfs.path || '';
        }
    } catch {
        // Non-critical — NFS fields stay empty
    }

    // The detail is opened to watch — auto-start live at high quality, no
    // manual button. The device session is freed on unmount (composable stop).
    startStream(0);
});

// -- Helpers --
function formatBitrate(kbps: number): string {
    if (kbps >= 1024) return `${(kbps / 1024).toFixed(1)} Mbps`;
    return `${kbps} Kbps`;
}

function formatFileTs(ts?: number): string {
    if (!ts) return '—';
    return new Date(ts * 1000).toLocaleString();
}

function statisticValue(value: number | null, format: {unit: string; digits?: number}): string {
    return value === null ? 'Unavailable' : `${value.toFixed(format.digits ?? 1)} ${format.unit}`;
}

function zoneColor(rgb?: number[]): string {
    if (!rgb || rgb.length < 3) return 'var(--color-text-disabled)';
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}
</script>

<style scoped>
.et-camera__trailing {
    margin-left: auto;
}
.et-camera__section-header--spaced {
    margin-top: var(--space-2);
}
.et-camera__refresh {
    cursor: pointer;
}

.et-camera {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
}

/* Badges */
.et-camera__badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1-5);
}
.et-camera__badge {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--type-body);
    font-weight: var(--font-bold);
    padding: var(--space-0-5) var(--space-2);
    border-radius: var(--radius-sm);
    letter-spacing: var(--tracking-wide);
}
.et-camera__badge--armed {
    background-color: color-mix(in srgb, var(--color-success) 15%, transparent);
    color: var(--color-success-text);
}
.et-camera__badge--disarmed {
    background-color: var(--color-surface-2);
    color: var(--color-text-disabled);
}
.et-camera__badge--privacy {
    background-color: color-mix(in srgb, var(--color-status-warn) 15%, transparent);
    color: var(--color-warning-text);
}
.et-camera__badge--motion {
    background-color: color-mix(in srgb, var(--color-danger) 15%, transparent);
    color: var(--color-danger-text);
    animation: pulse-badge 1.5s ease-in-out infinite;
}
.et-camera__badge--recording {
    background-color: color-mix(in srgb, var(--color-status-off) 15%, transparent);
    color: var(--color-danger-text);
    animation: pulse-badge 1.5s ease-in-out infinite;
}
@keyframes pulse-badge {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.5; }
}

/* Controls */
.et-camera__controls {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-1-5);
}
.et-camera__ctrl-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1-5);
    padding: var(--space-2);
    border-radius: var(--radius-md);
    border: 1px solid var(--color-border-default);
    background-color: var(--color-surface-2);
    color: var(--color-text-tertiary);
    font-size: var(--type-body);
    font-weight: var(--font-medium);
    cursor: pointer;
    transition: background-color var(--duration-fast) var(--ease-default),
                color var(--duration-fast) var(--ease-default);
}
.et-camera__ctrl-btn:hover:not(:disabled) {
    background-color: var(--color-surface-3);
    color: var(--color-text-primary);
}
.et-camera__ctrl-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}
.et-camera__ctrl-btn--active {
    background-color: color-mix(in srgb, var(--color-success) 15%, transparent);
    border-color: var(--color-success);
    color: var(--color-success-text);
}
.et-camera__ctrl-btn--warn {
    background-color: color-mix(in srgb, var(--color-status-warn) 15%, transparent);
    border-color: var(--color-status-warn);
    color: var(--color-warning-text);
}
.et-camera__ctrl-btn--rec {
    background-color: color-mix(in srgb, var(--color-status-off) 15%, transparent);
    border-color: var(--color-status-off);
    color: var(--color-danger-text);
}
.et-camera__ctrl-btn--danger {
    color: var(--color-danger-text);
}
.et-camera__ctrl-btn--danger:hover:not(:disabled) {
    background-color: color-mix(in srgb, var(--color-danger) 15%, transparent);
}

/* Sections */
.et-camera__section {
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-md);
    padding: var(--space-2);
    display: flex;
    flex-direction: column;
    gap: var(--space-1-5);
}
.et-camera__stats dd {
    color: var(--color-text-primary);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
}
.et-camera__stats dt,
.et-camera__stats-note {
    color: var(--color-text-tertiary);
    font-weight: var(--font-normal);
}
.et-camera__section-header {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    font-size: var(--type-body);
    font-weight: var(--font-semibold);
    color: var(--color-text-tertiary);
}

/* Live View */
.et-camera__live {
    display: flex;
    flex-direction: column;
    gap: var(--space-1-5);
}
.et-camera__live-badge {
    font-size: var(--type-body);
    font-weight: var(--font-bold);
    color: var(--color-status-off);
    letter-spacing: var(--tracking-wide);
    animation: pulse-badge 1.5s ease-in-out infinite;
}
.et-camera__viewfinder {
    position: relative;
    width: 100%;
    border-radius: var(--radius-md);
    overflow: hidden;
    background-color: var(--color-surface-0);
    aspect-ratio: 16 / 9;
    border: 1px solid var(--color-border-default);
    transition: border-color 0.2s ease;
}
.et-camera__viewfinder--active {
    border-color: var(--color-primary);
}
.et-camera__video {
    width: 100%;
    height: 100%;
    display: block;
    object-fit: contain;
}
.et-camera__video--idle {
    opacity: 0;
}
/* Idle overlay — centered camera icon + stream buttons */
.et-camera__idle-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    /* Dark feed backdrop — intentionally darker than --color-surface-bg to simulate "no signal". */
    background: radial-gradient(
        ellipse at center,
        rgba(var(--color-surface-bg-rgb), 0.95) 0%,
        rgba(0, 0, 0, 0.98) 100%
    );
}
.et-camera__idle-icon {
    font-size: var(--type-subheading);
    color: var(--color-text-disabled);
    opacity: 0.5;
}
.et-camera__idle-text {
    font-size: var(--type-body);
    color: var(--color-text-disabled);
    letter-spacing: var(--tracking-wide);
    text-transform: none;
}
.et-camera__connecting-text {
    font-size: var(--type-body);
    color: var(--color-text-tertiary);
}
.et-camera__start-btns {
    display: flex;
    gap: var(--space-1-5);
    flex-wrap: wrap;
    justify-content: center;
    padding: var(--space-1) var(--space-2) 0;
}
.et-camera__start-btn {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    padding: var(--space-1-5) var(--space-3);
    border-radius: var(--radius-md);
    border: 1px solid var(--color-border-strong);
    background-color: var(--state-hover-bg-strong);
    color: var(--color-text-primary);
    font-size: var(--type-body);
    font-weight: var(--font-medium);
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
}
.et-camera__start-btn:hover {
    background-color: var(--color-text-disabled);
    border-color: var(--color-text-quaternary);
}
/* Stream controls overlay — bottom bar when streaming */
.et-camera__stream-overlay {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-2);
    background: linear-gradient(transparent, var(--color-overlay-heavy));
    opacity: 0;
    transition: opacity 0.2s ease;
}
.et-camera__viewfinder:hover .et-camera__stream-overlay {
    opacity: 1;
}
.et-camera__stream-info {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    font-size: var(--type-body);
    color: var(--color-text-primary);
    font-weight: var(--font-medium);
}
.et-camera__live-dot {
    width: 6px;
    height: 6px;
    border-radius: var(--radius-full);
    background-color: var(--color-status-off);
    animation: pulse-badge 1.5s ease-in-out infinite;
}
.et-camera__stream-actions {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
}
.et-camera__quality-bar {
    display: flex;
    gap: var(--space-1);
}
.et-camera__quality-btn {
    padding: var(--space-0-5) var(--space-2);
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-strong);
    background-color: var(--color-overlay-light);
    color: var(--color-text-secondary);
    font-size: var(--type-body);
    font-weight: var(--font-medium);
    cursor: pointer;
    transition: all 0.15s ease;
}
.et-camera__quality-btn:hover {
    background-color: var(--color-text-disabled);
    color: var(--color-text-inverse);
}
.et-camera__quality-btn--active {
    background-color: var(--color-primary);
    border-color: var(--color-primary);
    color: var(--color-text-inverse);
}
.et-camera__stop-btn {
    padding: var(--space-0-5) var(--space-2);
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-strong);
    background-color: rgba(var(--color-danger-rgb), 0.4);
    color: var(--color-danger-text);
    font-size: var(--type-body);
    font-weight: var(--font-medium);
    cursor: pointer;
}
.et-camera__stop-btn:hover {
    background-color: rgba(var(--color-danger-rgb), 0.6);
}
.et-camera__restart-link {
    color: var(--color-primary);
    cursor: pointer;
    text-decoration: underline;
    font-size: var(--type-body);
}
.et-camera__restart-link:hover {
    color: var(--color-primary-hover);
}

/* Key-value grid (read-only rows) */
.et-camera__kv-grid {
    display: flex;
    flex-direction: column;
    gap: var(--space-0-5);
}
.et-camera__kv {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: var(--type-body);
}
.et-camera__kv > span:first-child {
    color: var(--color-text-disabled);
}
.et-camera__kv > span:last-child {
    color: var(--color-text-tertiary);
    font-weight: var(--font-medium);
}

/* Toggle buttons */
.et-camera__toggle-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) 0;
}
.et-camera__toggle-label {
    font-size: var(--type-body);
    color: var(--color-text-disabled);
}
.et-camera__toggle-btn {
    padding: var(--space-0-5) var(--space-2);
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-default);
    background-color: var(--color-surface-2);
    color: var(--color-text-disabled);
    font-size: var(--type-body);
    font-weight: var(--font-bold);
    cursor: pointer;
    letter-spacing: var(--tracking-wide);
    transition: all var(--duration-fast) var(--ease-default);
}
.et-camera__toggle-btn--on {
    background-color: color-mix(in srgb, var(--color-success) 15%, transparent);
    border-color: var(--color-success);
    color: var(--color-success-text);
}

/* Stream config */
.et-camera__config-notice {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--type-body);
    color: var(--color-text-disabled);
    padding: var(--space-0-5) 0;
}
.et-camera__stream-config {
    padding: var(--space-1-5);
    border-radius: var(--radius-sm);
    background-color: var(--color-surface-2);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
}
.et-camera__stream-config-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
}
.et-camera__stream-label {
    font-size: var(--type-body);
    font-weight: var(--font-bold);
    color: var(--color-text-disabled);
}
.et-camera__stream-res {
    font-size: var(--type-body);
    color: var(--color-text-tertiary);
    font-weight: var(--font-medium);
}
.et-camera__saved-msg {
    display: flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--type-body);
    color: var(--color-success-text);
    font-weight: var(--font-medium);
    animation: fade-saved 2s ease forwards;
}
@keyframes fade-saved {
    0%, 70% { opacity: 1; }
    100% { opacity: 0; }
}
.et-camera__select {
    padding: var(--space-1) var(--space-1-5);
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-default);
    background-color: var(--color-surface-3);
    color: var(--color-text-primary);
    font-size: var(--type-body);
    cursor: pointer;
}
.et-camera__cap-badge {
    margin-left: auto;
    font-size: var(--type-body);
    font-weight: var(--font-medium);
    color: var(--color-text-disabled);
}

/* Storage */
.et-camera__storage-empty {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    font-size: var(--type-body);
    color: var(--color-text-disabled);
    padding: var(--space-1) 0;
}
.et-camera__storage-actions {
    display: flex;
    gap: var(--space-1-5);
}
.et-camera__storage-actions .et-camera__ctrl-btn {
    flex: 1;
    font-size: var(--type-body);
    padding: var(--space-1-5);
}

/* NFS */
.et-camera__nfs {
    border-top: 1px solid var(--color-border-default);
    padding-top: var(--space-1-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-1-5);
}
.et-camera__nfs-header {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    font-size: var(--type-body);
    font-weight: var(--font-semibold);
    color: var(--color-text-disabled);
}
.et-camera__nfs-fields {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
}
.et-camera__input {
    padding: var(--space-1-5) var(--space-2);
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-default);
    background-color: var(--color-surface-2);
    color: var(--color-text-primary);
    font-size: var(--type-body);
}
.et-camera__input::placeholder {
    color: var(--color-text-disabled);
}

/* Zones */
.et-camera__zone {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    padding: var(--space-1) var(--space-1-5);
    border-radius: var(--radius-sm);
    background-color: var(--color-surface-2);
    font-size: var(--type-body);
}
.et-camera__zone-dot {
    width: 8px;
    height: 8px;
    border-radius: var(--radius-full);
    flex-shrink: 0;
}
.et-camera__zone-name {
    color: var(--color-text-tertiary);
    font-weight: var(--font-medium);
    flex: 1;
}
.et-camera__zone-input {
    flex: 1;
    padding: var(--space-0-5) var(--space-1);
    border-radius: var(--radius-sm);
    border: 1px solid transparent;
    background: transparent;
    color: var(--color-text-tertiary);
    font-size: var(--type-body);
    font-weight: var(--font-medium);
}
.et-camera__zone-input:focus {
    border-color: var(--color-border-strong);
    background-color: var(--color-surface-3);
    outline: none;
}
.et-camera__zone-motion {
    color: var(--color-danger-text);
    animation: pulse-badge 1.5s ease-in-out infinite;
}
.et-camera__zone-del {
    color: var(--color-text-disabled);
    cursor: pointer;
    padding: var(--space-0-5);
    font-size: var(--type-body);
}
.et-camera__zone-del:hover {
    color: var(--color-danger-text);
}
.et-camera__zone-add {
    display: flex;
    gap: var(--space-1-5);
    align-items: center;
}
.et-camera__file-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-0-5);
    max-height: 10rem;
    overflow-y: auto;
}
.et-camera__file-row {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    font-size: var(--type-body);
    padding: var(--space-0-5) var(--space-1);
    border-radius: var(--radius-sm);
}
.et-camera__file-row:nth-child(even) {
    background-color: var(--color-surface-2);
}
.et-camera__file-name {
    flex: 1;
    color: var(--color-text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.et-camera__file-size {
    color: var(--color-text-disabled);
    flex-shrink: 0;
}

/* Snapshot preview */
.et-camera__snapshot {
    border: 1px solid var(--color-border-default);
    border-radius: var(--radius-md);
    padding: var(--space-2);
    display: flex;
    flex-direction: column;
    gap: var(--space-1-5);
}
.et-camera__snapshot-close {
    margin-left: auto;
    color: var(--color-text-disabled);
    cursor: pointer;
    padding: var(--space-0-5);
    font-size: var(--type-body);
}
.et-camera__snapshot-close:hover {
    color: var(--color-text-primary);
}
.et-camera__snapshot-img {
    width: 100%;
    border-radius: var(--radius-sm);
    object-fit: contain;
}

/* Night vision mode buttons */
.et-camera__nv-modes {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: var(--space-1-5);
}
.et-camera__nv-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-1);
    padding: var(--space-1-5);
    border-radius: var(--radius-sm);
    border: 1px solid var(--color-border-default);
    background-color: var(--color-surface-2);
    color: var(--color-text-disabled);
    font-size: var(--type-body);
    font-weight: var(--font-medium);
    cursor: pointer;
    transition: all var(--duration-fast) var(--ease-default);
}
.et-camera__nv-btn:hover {
    background-color: var(--color-surface-3);
    color: var(--color-text-primary);
}
.et-camera__nv-btn--active {
    background-color: color-mix(in srgb, var(--color-primary) 15%, transparent);
    border-color: var(--color-primary);
    color: var(--color-primary);
}

/* Error */
.et-camera__error-msg {
    display: flex;
    align-items: center;
    gap: var(--space-1-5);
    font-size: var(--type-body);
    color: var(--color-danger-text);
    padding: var(--space-1) 0;
}
</style>
