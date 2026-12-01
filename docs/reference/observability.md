<!-- audience: public -->
# Observability & Debug System

The Fleet Management application includes a built-in observability system for monitoring, debugging, and identifying performance bottlenecks in production. The system uses **tiered debug levels** to control overhead, allowing safe use even on large instances with thousands of devices.

## Container Log Viewer (Dozzle)

For Docker container-level logs, the deploy script supports an optional [Dozzle](https://dozzle.dev) integration:

```bash
DOZZLE_USERS_FILE=/absolute/path/users.yml ./deploy/deploy-public.sh up --logging
```

Dozzle provides a browser-based, real-time view of container logs on
`127.0.0.1:9999`. Simple authentication is mandatory. Generate the users file
with an explicit read-only `none` role, and expose the loopback listener through
your authenticated administrative access path if remote viewing is required.
Dozzle has no direct Docker socket mount: it reads through an internal
Docker-socket proxy that permits only the container, event, and information
APIs and rejects writes.

This complements the application-level observability system described below, which provides structured metrics, counters, and timings from inside Fleet Manager.

### Prometheus metric contract

Every defined application metric has one explicit Prometheus name. Counter
names end in `_total`. Time values use seconds, while byte values use bytes.
Internal counters may keep implementation-oriented keys and millisecond values;
the metric definition owns the public name and any unit conversion.

Browser telemetry uses the bounded `fm_application_events_total` family.
Registered internal measurements without a dedicated family use one of
`fm_internal_events_total`, `fm_internal_labeled_events_total`,
`fm_internal_values`, or `fm_internal_labeled_values`. Their registered key is
preserved in the `event` or `metric` label. For a labeled measurement, its sorted
labels are preserved as JSON in the `labels` label. Unknown internal names are
rejected and logged; an internal key is never converted into a Prometheus metric
name. The exporter contract fixture rejects duplicate, invalid, or non-canonical
public names.

### Proxy metrics and access log

Traefik exports its own Prometheus metrics on the internal port 8083
(`FM_PROXY_METRICS`, on by default) and can write a JSON access log without
headers or query strings (`FM_PROXY_ACCESS_LOG`, off by default). Use them to
tell a proxy 502 from an app error: `OriginStatus` and `OriginDuration` show
what Fleet Manager returned, `Overhead` shows time spent in the proxy. See
the [environment reference](../public/reference/env-reference.md#proxy-metrics-and-access-log-traefik).

---

## Debug Tiers

| Level | Name | Overhead | What It Shows | Production Safe? |
| ----- | ---- | -------- | ------------- | --------------- |
| 0 | OFF | Zero | Logs only | Yes |
| 1 | Light | Negligible | System vitals + module gauges | Yes |
| 2 | Medium | Low | Light + counters + RPC/DB timings | Yes |
| 3 | Full | Moderate | Medium + WS msg/s + pending RPCs + client ring buffer | Use with caution |

**Key design principle:** Each recording function checks `if (level < requiredTier) return;`, a single integer comparison, so disabled tiers have effectively zero overhead. Module stat getters only run when `/health` is polled (not on every message).

## How to Enable

### UI Toggle (Settings > Log)

Click the level button in the toolbar. It cycles: OFF → Light → Medium → Full → OFF. The button changes color to indicate the current tier:

- OFF: gray
- Light: blue
- Medium: yellow
- Full: red

### Browser Console

```javascript
window.fmObservability(2)  // Set to Medium
window.fmObservability(0)  // Turn off
```

### Environment Variable

Set `FM_OBSERVABILITY=true` in the deployment config to start with Level 2 (Medium) enabled by default.

### localStorage

```text
fm_obs_level = '0' | '1' | '2' | '3'
```

### REST API

The POST endpoints require a platform-admin bearer token. Only `GET /health`
is public.

```bash
# Set level
curl -X POST /health/observability \
  -H 'Authorization: Bearer <platform-admin-pat>' \
  -H 'Content-Type: application/json' -d '{"level": 2}'

# Legacy boolean (backward compatible)
curl -X POST /health/observability \
  -H 'Authorization: Bearer <platform-admin-pat>' \
  -H 'Content-Type: application/json' -d '{"enabled": true}'

# Reset all timings and counters
curl -X POST /health/observability/reset \
  -H 'Authorization: Bearer <platform-admin-pat>'

# Get current metrics (public)
curl /health
```

## Backend Architecture

### Observability.ts (Core Module)

Located at `backend/src/modules/Observability.ts`. Central metrics collection with three mechanisms:

1. **Module Getters** (Tier 1+): Modules register lightweight stat-getter functions that read `.size` from existing Maps, O(1), no iteration. Only called when `/health` is polled.

2. **Incremental Counters** (Tier 2+): One-line `incrementCounter('name')` calls at existing code points. Cumulative values, never iterate device lists.

3. **Timing Maps** (Tier 2+): Per-RPC-method and per-DB-method timing stats (count, avgMs, maxMs).

### Registered Modules

| Module | Stats | Source |
| ------ | ----- | ------ |
| devices | `total` (device count) | DeviceCollector.ts |
| events | `listeners`, `eventTypes`, `groupCacheSize`, `groupVersion` | EventDistributor.ts |
| statusQueue | `pending`, `queueSize`, `flushing` | ShellyMessageHandler.ts |
| audit | `queueLength` | AuditLogger.ts |
| deviceInit | `active`, `queued` | ShellyWebsocketHandler.ts |
| commander | `registered` (component count) | Commander.ts |
| waitingRoom | `pendingDevices` (number), `reconnectLimiterKeys` (number) | WaitingRoom/index.ts |
| dbPool | `total`, `idle`, `waiting` (connection pool stats) | Main PostgreSQL pool statistics boundary |
| deviceLoad | `rows`, `registered`, `gap`, `failed`, `failedIds` (saved rows vs rows in memory, last load pass) | device/deviceLoadLedger.ts |

### Tracked Counters

| Counter | Incremented In | Tier |
| ------- | -------------- | ---- |
| `devices_connected` | DeviceCollector.register() | 2 |
| `devices_disconnected` | DeviceCollector.deleteDevice() | 2 |
| `status_messages` | ShellyMessageHandler.statusSelectivePush() | 2 |
| `status_flushes` | ShellyMessageHandler flush interval | 2 |
| `audit_entries` | AuditLogger.log() | 2 |
| `audit_flushes` | AuditLogger.flushAuditLogQueue() | 2 |
| `ws_connections` | ClientWebsocketHandler on connect | 2 |
| `ws_disconnections` | ClientWebsocketHandler on close | 2 |
| `device_inits_started` | ShellyWebsocketHandler.acquireInitSlot() | 2 |
| `device_inits_completed` | ShellyWebsocketHandler.releaseInitSlot() | 2 |
| `device_inits_failed` | ShellyWebsocketHandler error catch | 2 |
| `device_gather_abandoned_total` | deviceIngress/gatheredDeviceData: a waiting-room gather was cut; `reason` label is `deadline`, `socket_closed`, `take_timeout` or `reclaimed` | 2 |
| `events_broadcast` | EventDistributor.notifyAll() | 2 |
| `rpc_success` | Commander: RPC dispatched successfully | 2 |
| `rpc_errors` | Commander: RPC dispatch error | 2 |
| `waiting_room_approved` | WaitingRoom: device accepted | 2 |
| `waiting_room_quarantined` | WaitingRoom: device quarantined (destructive) | 2 |
| `waiting_room_denied` | WaitingRoom: device rejected | 2 |
| `waiting_room_evicted` | WaitingRoom: pending device evicted; has `reason` label (`ttl` or `capacity`) | 2 |
| `waiting_room_reconnect_limited` | WaitingRoom: device blocked by reconnect limiter | 2 |
| `ws_auth_queue_drops` | ClientWebsocketHandler: messages dropped while auth queue full | 2 |
| `device_load_failures` | PostgresProvider.loadSavedDevices(): a saved row could not become a device | 2 |
| `device_load_reconcile_recovered` | device/deviceLoadReconcile.ts: rows registered by the timer that boot had missed | 2 |
| `device_event_rows_skipped_deleted_device_total` | deviceEvents/DeviceEventDrainer.ts: queued event rows not stored because their device was deleted first; the rest of the batch is stored | 2 |
| `outbox_unflushed_groups_reflushed` | delivery/OutboxWorker.ts: groups re-flushed because an alert job committed but its flush was lost | 2 |
| `outbox_unflushed_sweep_errors` | delivery/OutboxWorker.ts: the unflushed-group sweep failed | 2 |
| `audit_write_dropped` | AuditLogger.ts: audit rows lost after their retries because the Redis overflow stream also refused them | 2 |
| `ingress_audit_postgres_fallback` | deviceIngress/ingressAuditBuffer.ts: device admission audit rows written to PostgreSQL directly because the Redis stream refused them or did not answer within `FM_STATUS_REDIS_APPEND_TIMEOUT_MS` | 2 |
| `ingress_audit_dropped` | deviceIngress/ingressAuditBuffer.ts: device admission audit rows lost because the Redis stream refused them (at its cap or past the append timeout) and the direct PostgreSQL write also failed; a warning is logged | 2 |
| `status_queue_spilled` | ShellyMessageHandler.ts: status messages or rows sent to the status Redis stream instead of the in-memory queue, because the queue held `FM_STATUS_QUEUE_MAX` messages or rows (for example while Redis and PostgreSQL are both down) | 2 |
| `status_stream_append_errors` | status/StatusStream.ts: status Redis stream appends that failed; a failed spill loses its rows (`fm_status_stream_append_errors_total`) | 2 |
| `device_takeover_refused_total` | deviceIngress/sessionProof.ts: a socket without a credential was refused because a live session already holds the device id (close 1008 `session_in_use`) | 2 |
| `device_write_fenced_total` | deviceConnectionFence.ts: rows of a device write rejected by the connection epoch fence (counted in shadow, dropped in enforce); `path` label: `status`, `snapshot`, `lifetime`, `presence`, `em_sync`, `em_counter_reading`, `device_event`, `journal` | 2 |
| `device_takeover_total` | deviceIdentityRuntime.ts: a connection epoch claim replaced another process's owner; `proven` label | 2 |
| `device_epoch_claim_refused_total` | deviceIdentityRuntime.ts: a connection epoch claim did not win; `reason` label: `busy`, `identity_hold`, `unavailable`, `release_failed`, `restore_failed` | 2 |
| `device_takeover_kicked_total` | deviceIdentityRuntime.ts: a peer's takeover signal closed this process's older socket (enforce) | 2 |
| `device_isolation_closed_total` | deviceIdentityRuntime.ts: sockets closed because this node reached neither PostgreSQL nor Redis for `FM_DEVICE_ISOLATION_CLOSE_MS` (enforce) | 2 |
| `device_ws_unverified_total` | discovery/admitDevice.ts, deviceIngress/rotationWorker.ts: a device was set up with, or found with, `ssl_ca` `*` (no certificate check) | 2 |
| `device_new_device_rate_limited_total` | shellyIngressGate.ts: an org-wide credential hit its hourly cap for unseen device ids | 2 |
| `firmware_url_origin_unconfigured_total` | firmwareUrlGuard.ts: a firmware URL was accepted because no trusted origin is configured | 2 |
| `ws_session_expired_closes` | ConnectionContext.ts: a browser socket was closed because its token expired (code 4402) | 2 |
| `ws_idle_recheck_total` | ConnectionContext.ts: an idle or stale browser socket was re-checked; also counted when a token expiry is unknown | 2 |
| `ws_idle_recheck_errors` | ConnectionContext.ts: an idle re-check failed (a socket closes only after 3 failures in a row) | 2 |
| `auth_username_email_claim_absent` | TokenAuthenticator.ts: the email was used as the username and the token had no `email_verified` claim | 2 |
| `node_red_relay_refused_total` | MessageHandler.ts: a Node-RED service user relay call was refused (method not allowed); firmware refusals are not counted here | 2 |
| `delivery_private_legacy_switch_total` | delivery/egressPolicy.ts: a private target was allowed only because of the deprecated `FM_DELIVERY_ALLOW_PRIVATE_HOSTS` | 2 |
| `delivery_response_truncated_total` | delivery/adapters/_http.ts: a webhook reply was cut at `FM_DELIVERY_RESPONSE_MAX_BYTES` | 2 |
| `ws_token_expiry_unknown_total` | ConnectionContext.ts: a browser socket opened or rotated its token with no known expiry, so only the idle re-check covers it | 2 |
| `device_gui_ws_origin_refused_total` | web/deviceGuiOrigin.ts: a device GUI socket upgrade was refused because its Origin is foreign (403) | 2 |
| `alert_flush_cross_org_skipped` | AlertEngine.ts: alerts of another organization were skipped while flushing a delivery group | 2 |
| `auth_failures` | authn/TokenAuthenticator.ts, authn/ExternalTokenUserResolver.ts: a failed authentication, exported as `fm_auth_failures_total{reason}`; `reason` is `token_missing`; `token_expired`, `token_revoked` or `token_unknown` (a Fleet API key with a valid signature that has expired, or whose stored row is revoked or absent, including rows the retention sweep deleted; such keys never reach Zitadel); `token_inactive` (Zitadel introspection answered not active; RFC 7662 gives no reason); `login_server_error` (introspection timed out or failed, so a rise means the login server, not the tokens); or, after a token passed introspection, `org_missing`, `org_mismatch`, `project_mismatch` or `client_refused`. The client gets the same answer for every reason. No user, subject or organization labels | 2 |
| `device_event_stream_append_errors` | DeviceEventLogger.ts, deviceEvents/DeviceEventStream.ts: device-event batches not stored in the Redis Stream (they go to the database queue), exported as `fm_device_event_stream_append_errors_total{reason}`; `reason` is `refused` (stream cap, rate limit or Redis write limit) or `error` | 2 |
| `device_ownership_errors_total` | redis/ports.redis.ts: a device ownership command failed in Redis; `op` label: `claim`, `renew`, `release`, `lookup` | 2 |
| `redis_cmd_errors_total` | redis/RedisStream.ts, redis/RedisPubSub.ts: a Redis command failed; a refusal at the Redis write limit is not counted here (see `fm_redis_write_backpressure_rejected_total`); `command` label is the method name (`append`, `appendIfBelowCap`, `appendEachIfBelowCap`, `appendIfBelowCapAndAdvanceHighWater`, `appendGroupsWithinByteBudget`, `appendAndCountTrim`, `refreshTtl`, `ensureGroup`, `setGroupId`, `rangeAfter`, `rangeFromStart`, `deleteEntries`, `readPending`, `readGroup`, `ack`, `ackAndDelete`, `pendingSummary`, `pendingDeliveryCounts`, `autoclaim`, `publish`) | 2 |
| `em_syncs_skipped_no_data` | ShellyEmHandler.ts: an EM channel pass stopped without data; `reason` label: `prefetch_no_cursor`, `no_last_sync_row`, `invalid_rpc_response` | 2 |

### Gauges added for the security review

| Gauge | Meaning |
|---|---|
| `device_takeover_challenge_ms` | Time the last ping to a live incumbent session took, when a new socket asked for the same device id |
| `user_erasure_queue_age_seconds` | Age of the oldest waiting user erasure job (zitadelActions/inboxWorker.ts) |
| `alert_sweep_orgs_not_reached` | Organizations the last alert rule sweep tick did not start (alert/RuleSweep.ts); the next tick resumes after the last org it started |

### Labeled counters added for the security review

| Counter | Labels | Meaning |
|---|---|---|
| `backup_capture_refused_total` | `reason`: `too_large`, `device_fs_size`, `deadline`, `iterations`, `no_progress`, `chunk_oversize` | BackupComponent.ts: a backup capture from a device was stopped by a limit |
| `upload_quota_refused_total` | `reason`: `user_sessions`, `org_bytes`, `declared_size`, `disk_low` | uploads/uploadQuota.ts: an upload session was refused (RateLimitExceeded, HTTP 429) |
| `mcp_token_self_approval_total` | `method_class` | ai/agentOperate.ts: a write that needs a person ran on an agent token because `FM_MCP_TOKEN_SELF_APPROVAL=legacy` is set |
| `metrics_denied_total` | `reason`: `not_platform_admin` | web/utils/authMiddleware.ts: `/metrics` answered 403 `metrics_forbidden` to a signed-in user who may not read server health (`canReadServerHealth`) |

### Application events that are not Prometheus families

These five names go through `incrementApplicationEvent` (`observability/counters.ts`). They are counted as application events only and are not registered metric families:

- `device_frame_sanitized`: a device frame held a NUL or lone surrogate and was escaped.
- `device_frame_bad_src`: a device frame was refused because its `src` held an unsafe character.
- `device_ingress_bad_id`: a handshake was refused because the device id is not a safe id.
- `device_id_contested`: a socket asked for a device id that belongs to another organization (one audit row per organization and id per hour).
- `device_org_token_would_redirect_total`: outside SaaS mode, an org-wide credential with an unseen id connected in `record_only` mode and would have gone to the waiting room (shellyIngressGate.ts).

### MCP metrics

Recorded at observability level 2 and up (`backend/src/modules/observability/mcpMetrics.ts`).
No user, organization or method labels.

| Metric | Labels |
|---|---|
| `fm_mcp_tool_calls_total` | `tool` (registered tool name, else `unknown`; past 64 names, `other`), `outcome` (`success`, `error`) |
| `fm_mcp_tool_duration_seconds` | histogram, `tool` |
| `fm_mcp_denials_total` | `reason` (stable MCP reason code) |
| `fm_mcp_rate_budget_exceeded_total` | `kind` (`read`, `write`) |
| `fm_mcp_approvals_total` | `outcome` (`asked`, `approved`, `refused`, `remembered`), `channel` (`prompt`, `token`, `standing`) |

### OpenTelemetry traces (MCP)

Off unless an OTLP collector is set: `OTEL_EXPORTER_OTLP_ENDPOINT` or
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (OTLP over HTTP), with optional
`OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME` (default `fleet-manager`) and
`OTEL_SDK_DISABLED=true` to force it off. Both fleet compose files pass these
through. Each MCP request is one server span named `<method> <tool>` (for
example `tools/call fm_read`) with `mcp.method.name`, `gen_ai.tool.name`,
`mcp.protocol.version`, and on failure status error with `error.type` set to
the stable reason. When the client sends a W3C `traceparent` (in `_meta` or the
HTTP header), the span joins that trace. No user, organization or argument
values are recorded (`backend/src/modules/observability/tracing.ts`).

### Saved device load gap

A saved device row that fails to build at boot is skipped, so the fleet keeps
running, but the device is then absent from every list until it is registered.
Each load pass measures membership per row and exports five gauges through
`fm_internal_values{metric="..."}`:

- `device_load_rows`: rows read from `device.list` in the last pass.
- `device_load_registered`: rows registered by the last pass.
- `device_load_gap`: rows the pass was responsible for that are not in memory.
  `0` when healthy. Alert when it is above `0`.
- `device_load_failed`: gap rows whose build threw or was rejected. The rest
  of the gap is rows not loaded yet. The `device load gap` error line states
  both counts.
- `device_load_waiting`: rows accepted while the device was asleep or offline
  that have no device snapshot yet. They are not in the gap; each registers
  on the device's next report. A value that never falls means a device never
  woke.

Every failed row is logged at `error` with its stack and kept in the
`deviceLoad` module (`failed`, `failedIds`) so the reason can be read from
`/health/full` without the log. A reconcile timer
(`FM_DEVICE_LOAD_RECONCILE_MS`, default 300000, `0` disables) reads only
`external_id`, `id` and `updated` for every physical row
(`device.fn_list_row_versions`, served by a partial covering index), fetches
the full snapshot only for rows missing from memory, and skips a failed row
until its `updated` column changes. A waiting row is skipped the same way.
A healthy tick reads no snapshot column.
Rows registered by the timer are counted in
`device_load_reconcile_recovered` and logged at `error` with their ids.

### Health Endpoint Response

`GET /health` (public, no auth) is the liveness probe only:

```json
{ "online": true, "version": "x.y.z" }
```

`GET /health/full` (requires admin auth, `Authorization: Bearer <admin-pat>`) returns
the rich snapshot below. Per audit CR-49 (commit `5702a20f`), this split keeps
internal metrics + build commit + authz state from leaking to unauthenticated
callers on OSS / public deployments.

The `metrics` block scales with the current observability level:

```json
{
  "online": true,
  "version": "x.y.z",
  "metrics": {
    "level": 2,
    "uptimeS": 3600,
    "eventLoopLagMs": 2,
    "memory": { "rssM": 150, "heapUsedM": 80, "heapTotalM": 128, "heapTrend": "stable" },
    "wsClients": 5,
    "modules": {
      "devices": { "total": 500 },
      "events": { "listeners": 45, "eventTypes": 8, "groupCacheSize": 450 },
      "statusQueue": { "pending": 0, "queueSize": 15, "flushing": false },
      "deviceInit": { "active": 2, "queued": 0 },
      "audit": { "queueLength": 3 },
      "commander": { "registered": 28 },
      "dbPool": { "total": 10, "idle": 8, "waiting": 0 },
      "deviceLoad": { "rows": 142, "registered": 141, "gap": 1, "failed": 1, "failedIds": "shellypro2pm-aabbcc" }
    },
    "counters": { "devices_connected": 512, "rpc_success": 890 },
    "rpcTimings": { "Device.List": { "count": 42, "avgMs": 12, "maxMs": 45 } },
    "rpcRequestAvgMs": 12.4,
    "dbTimings": { "fn_fetch_devices": { "count": 100, "avgMs": 3, "maxMs": 15 } },
    "rpcErrors": [
      { "method": "Device.GetConfig", "error": "timeout after 10000ms", "ts": 1700000000000 }
    ],
    "initFailures": [
      { "shellyID": "shellyplus1-AABBCC", "error": "connection refused", "ts": 1700000000000 }
    ]
  }
}
```

Tier gating:

- **Level 0**: `metrics` is `null`
- **Level 1**: `level`, `uptimeS`, `eventLoopLagMs`, `memory` (with `heapTrend`), `wsClients`, `modules`
- **Level 2+**: Level 1 + `counters`, `rpcTimings`, `rpcRequestAvgMs`, `dbTimings`, `rpcErrors`, `initFailures`

`rpcRequestAvgMs` is the RPC latency the Monitoring page shows. It is the total
duration of RPC requests dispatched by Commander divided by their count, for
this process only, since process start or the last reset (disabling
observability resets it). It is counted at every observability level but
reported only at level 2+.

- Counted: successful requests, and requests that fail after dispatch starts
  (unknown method, permission denied by the component, Node-RED denylist,
  validation and handler errors).
- Counted once: an RPC a handler calls inside a request is part of that
  request, not a second one.
- Not counted: rejections before dispatch (authentication, rate limits,
  shutdown), WebSocket lifetimes, event and Waiting Room phase timings. Those
  stay in `rpcTimings` as diagnostics.
- `null` when no request was counted; the page shows it as unknown.

`wsClientHealth` (every tier, this process only): `currentStrugglingClients` is the open browser sockets with more than `FM_WS_SENDER_PAUSE_BYTES` queued now; `retainedIncidents` (null below level 2, where nothing is recorded), `retainedOldestTs` and `retainedNewestTs` (epoch ms, null when empty) describe the last 100 backpressure entries kept, which have no age limit.

`degraded: true` is added at the top level, at every tier, when
`device_load_gap` is above `0`. The response stays `200`: the service is up,
but some saved devices are not in memory.

## Frontend Architecture

### observability.ts (Frontend Core)

Located at `frontend/src/tools/observability.ts`. Mirrors the backend tier system:

- **RPC Timing Ring Buffer** (Tier 2+): Records the last 200 RPC calls with method, duration, and timestamp.
- **Counter Rate-of-Change Tracking** (Tier 2+): Computes per-minute rate of change for each counter between poll intervals.
- **WS Message Rate** (Tier 3): Counts WebSocket messages per second via a 1-second interval.
- **Pending RPC Count** (Tier 3): Tracks how many RPCs are awaiting responses.
- **Backend Metrics Cache**: Polls `/health` and caches the response for UI display.
- **Debug Report Export**: Fetches `/health/debug-report` from the backend and combines it with frontend state for a comprehensive JSON dump.

### Browser resource collection

`frontend/src/tools/browserResources.ts` collects local tab measurements at
Medium or Full. Lower tiers disconnect observers and clear the collected data.
No extra polling timer or external analytics service is added. Successful route
changes use fixed feature groups; unknown sections are `other`. Raw URLs, query
strings, DOM targets and device/customer IDs are not retained by this collector.
Visible and hidden windows remain separate, with time observed per group.
Entries that began before the current group/visibility window are excluded.

- Resource entries count completed browser resources and browser-reported transfer
  bytes. Zero transfer bytes can mean cache or restricted timing information;
  the zero-byte entry count is separate. This excludes WebSocket traffic and is
  not a measurement of all network traffic. Identity-file fetches are excluded.
- Long-task count and total duration describe main-thread stalls, not CPU percent.
- Slow-event count and maximum duration use Event Timing with a 16 ms threshold.
  This is not INP. Existing Web Vitals collection remains separate.
- Optional memory sampling uses `measureUserAgentSpecificMemory` on demand only
  when supported in a secure, cross-origin-isolated context. It reports the
  browser's page estimate, not server RAM or exact component memory. Unsupported,
  pending and failed readings remain explicit. No headers are changed to enable it.

Settings > Monitoring > Host shows these readings in a separate Current browser
panel. It identifies the built UI and displays unsupported memory as unavailable.
Local readings refresh even when backend polling fails.

A separate Connected browsers panel on the same screen lists the latest reports
from this organization's live tabs on this backend process. Each row names the
UI, a short connection ID for the tab, the feature group and tab state, plus
the report age. Whole-tab memory appears once per tab, never summed across
feature rows. The panel reads `System.GetBrowserResources` with the existing
monitoring poll only while it is open, and clears the list when it closes.
Tabs report with the existing 30-second telemetry batch; a tier change in one
tab follows in the browser's other tabs and clears their reports. Loading,
read errors, disabled server collection and truncated lists are stated, not
shown as zero. Compare equivalent workloads and browser versions, including an
idle baseline. A high value alone does not establish a bug or a memory leak.
Server CPU/RAM remain separate backend measurements.

### Log Page (Settings > Log)

The log page adapts its UI based on the current debug tier:

**Always visible:**

- Log output with level-based filtering (ALL, ERROR, WARN, INFO, DEBUG)
- Log level border colors (red = ERROR/FATAL, yellow = WARN, subtle gray = DEBUG)
- Log pinning (hover to reveal pin button, pinned logs appear at top)
- Text search across log messages (Ctrl+K / Cmd+K to focus)
- Copy, Download, Export Report, Clear buttons
- Auto-scroll toggle
- Keyboard shortcuts (Ctrl+K search, Ctrl+L clear, Escape dismiss)

**Tier 1 (Light) adds:**

- System vitals bar (uptime, event loop lag, memory with heap trend indicator, WS clients)
- Collapsible module performance grid with color-coded stat cards

**Tier 2 (Medium) adds:**

- Grouped counter display with rate-of-change (+N/min) indicators
- Sortable RPC timings table (click headers to sort)
- Sortable DB timings table
- RPC Errors panel (last 50 errors with timestamp, method, and error message)
- Init Failures panel (last 50 device init failures with shellyID and error)
- Reset Timings button

**Tier 3 (Full) adds:**

- Frontend metrics panel (WS msg/s, pending RPCs, client-side RPC ring buffer)
- Faster polling (2s instead of 5s)

### Module Card Colors

Module stat cards are color-coded to highlight bottlenecks:

- **Green** (default): Normal operation
- **Yellow**: Warning thresholds exceeded (e.g., >1000 devices, >50 active inits)
- **Red**: Critical thresholds exceeded (e.g., >5000 devices, >100 active inits, stuck flush)

### Device GUI Diagnostics

When OBS level >= 2, the Device Web GUI modal shows a collapsible section with device-specific RPC timings filtered from the ring buffer by shellyID.

The server also emits structured `device-gui` logs for the complete proxy path.
Each line carries a bounded stage and outcome plus the available logical device
ID, Shelly ID, target IP, short session trace, HTTP method, path, status, and
duration. Query strings, cookies, tokens, and payloads are not logged.

Follow one GUI attempt by filtering for `"event":"device_gui"` and its
eight-character `trace`. The normal sequence is:

1. `launch/requested`
2. `attestation/identity_matched`
3. `session/success`
4. `launch/success`
5. `http/success`
6. `websocket/success`
7. `websocket/closed` or `websocket/revoked`

The HTTP and WebSocket proxy responses include `X-FM-Device-GUI-Trace`.
HTTP responses also include `Server-Timing: device-gui;dur=...` for browser
network inspection.

| Metric | Meaning |
| --- | --- |
| `fm_device_gui_events_total{stage,outcome}` | Launch, identity, session, HTTP, and WebSocket results |
| `fm_device_gui_bytes_total{transport,direction}` | HTTP and WebSocket bytes in both directions |
| `fm_device_gui_duration_seconds_total{stage,outcome}` | Total operation time in seconds by stage and outcome |
| `fm_device_gui_duration_samples_total{stage,outcome}` | Operation samples used to calculate average time |
| `fm_device_gui_http_responses_total{status}` | Proxied HTTP responses by status class |
| `fm_device_gui_websocket_compression_total{offered,negotiated}` | Device GUI per-message deflate negotiation |
| `fm_device_gui_active_websockets` | Current Device GUI WebSocket count |

Common VPC failures are reported as `timeout`, `connection_refused`,
`connection_reset`, `unreachable`, `identity_mismatch`, or `device_changed`.
This distinguishes a missing route or firewall timeout from a reachable host
that is not the expected Shelly device.

### WebSocket Traffic Diagnostics

The shared browser and Shelly WebSocket servers track traffic without recording
message payloads.

| Metric | Meaning |
| --- | --- |
| `fm_ws_connection_events_total{traffic,outcome,compression}` | Open, close, and error events for client and device sockets |
| `fm_ws_compression_total{traffic,offered,negotiated}` | Connections with and without per-message deflate |
| `fm_ws_message_bytes_total{traffic,direction,format,negotiated}` | Decoded inbound text and binary message bytes |
| `fm_ws_message_size_bucket_total{traffic,direction,format,size,negotiated}` | Message counts split into bounded size buckets |
| `fm_ws_wire_bytes_total{traffic,direction,negotiated}` | TCP wire bytes on connections with or without negotiated compression |
| `fm_ws_closes_total{traffic,negotiated,code}` | Bounded close codes for connections with or without negotiated compression |
| `fm_ws_active_connections{traffic}` | Current client and device WebSocket count |
| `fm_ws_log_lines_dropped_total{kind}` | Server log lines dropped from the live console buffer; `kind` is `safe`, `detail` or `platform`. Each tenant that lost lines also gets a safe `log_lines_dropped` line with the count |
| `fm_console_log_fanout_dropped_total{stage}` | Server log lines not shared with peer processes over Redis; `stage` is `publish` (publish failed) or `receive` (malformed or over the bound) |

Connection-close debug lines include the traffic class, compression state,
close code, lifetime, and TCP bytes sent and received. Payload inspection is
intentionally excluded because device frames can contain credentials, commands,
and private sensor data.

Wire-byte counters are updated on the heartbeat interval and once more at close,
so long-lived device sockets remain visible in rate queries. Debug connection
logs include the remote IP for network diagnosis; apply the normal diagnostic
log retention and access policy to this data.

### Log Level Border Colors

Each log entry displays a subtle left border color based on its severity level:

- **Red** (`border-red-600`): ERROR and FATAL level logs
- **Yellow** (`border-yellow-600`): WARN level logs
- **Gray** (`border-neutral-700`): DEBUG level logs
- **Transparent**: INFO and other levels (no visible border)

This provides an at-a-glance visual scan of log severity without reading each entry.

### Log Pinning

Important log entries can be pinned for quick reference. Hover over any log entry to reveal a diamond-shaped pin button on the left side. Clicking it toggles the pin state:

- **Filled diamond**: Log is pinned
- **Empty diamond**: Log is not pinned

Pinned logs appear in a dedicated "Pinned" section at the top of the log area, above the scrolling log output. The pinned section shows the count of pinned logs and a "Clear pins" button to unpin all at once. Pins use the log's timestamp (`ts`) as identifier and are stored in the Pinia console store.

### Keyboard Shortcuts

The log page supports the following keyboard shortcuts:

| Shortcut | Action |
| -------- | ------ |
| `Ctrl+K` / `Cmd+K` | Focus the search input |
| `Ctrl+L` / `Cmd+L` | Clear all logs |
| `Escape` | Clear search query and blur search input |

Shortcuts are registered on mount and cleaned up on unmount to avoid leaks.

### Memory Trend Indicator

The System Vitals Bar (Tier 1+) displays a heap trend arrow next to the heap usage:

- **Red up arrow**: Heap is growing (potential memory leak)
- **Green down arrow**: Heap is shrinking (GC is reclaiming memory)
- **Gray right arrow**: Heap is stable

The `heapTrend` field is computed by the backend by comparing heap snapshots over time and is included in the `memory` object of the `/health` response.

### Grouped Counters

At Tier 2+, counters are grouped by their prefix (the part before the first underscore). For example, `devices_connected` and `devices_disconnected` appear under a "devices" group header, while `audit_entries` and `audit_flushes` appear under "audit". This makes it easier to find related counters in large deployments with many counter types.

### Rate-of-Change Display

Each counter in the grouped counter panel shows a rate-of-change indicator in the format `(+N/min)`. The frontend compares consecutive health snapshots and normalizes the change to a per-minute rate. If a cumulative counter decreases, it treats that as a reset and uses the current count as the observed activity since the reset. A first observation has no rate yet; zero-rate counters show no indicator. The same calculation is used for live readings and retained history. Activity between the last sample and an unseen reset cannot be recovered.

### Reading freshness and chart times

Monitoring keeps the last server readings when a live update fails. A shared
notice shows when they were last received, and their health status becomes
unknown. Before the first live reading, stored history does not count as current
health. A successful live update clears the notice. While polling is active,
existing poll ticks also mark readings stale after two polling intervals without
a successful update; browser timer throttling can delay that check.

Scheduled live requests do not overlap. Replies from older requests or a stopped
polling session cannot replace newer readings. Historical samples retain their
server timestamps and merge with live points received during the history request.
Expanded charts use these actual timestamps, rather than assuming equal spacing.
Their minimum and average include real zeros and negative measurements; nonfinite
values are excluded from summaries. Charts with missing measurements keep every
point so a gap remains visible; complete series keep peak-preserving sampling.
The monitoring store retains at most 720 points per chart. Switching monitoring
off pauses live polling; switching it back on resumes polling while the monitoring
page remains open. Leaving the page stops polling even if a level-change reply
arrives later.

When a module cannot collect a reading, its affected cards show `Unavailable`.
Missing inputs needed to judge health give an unknown status, unless another
measured value proves a problem.
An unavailable failure percentage stays unavailable; other measured inputs can
still determine the existing RPC or device-ingest category status.
A measured zero remains zero. Both small and expanded charts leave a gap for
missing measurements. The Host CPU chart uses user plus system CPU, matching
its headline. Node history, connection details and slow-operation windows
ignore replies belonging to a previous selection or a closed screen.

EM sync capacity shows active work against the scheduler's current `slotLimit`.
The configured `maxConcurrent` is shown separately as the maximum. Utilization
and capacity warnings use the current limit. If that limit is missing or zero,
the percentage is unavailable; a measured queue problem can still raise a warning.

### System-health alert retries

A failed system-health alert write is retried on later sweeps. An alert is
remembered as sent only after the alert engine accepts it. Resolving an alert
and saving its inbox and delivery records use one database transaction, so a
failure cannot leave the alert resolved without its notification records.
Only one scheduled sweep runs at a time, including while the database is slow.

With Redis enabled, the retry queue is saved before publication in
`FM_REDIS_KEY_PREFIX:v1:system-health:publication`, without expiry. It holds at
most three transitions per organization and check: the oldest failed transition
and the latest cycle. Repeated unwritten oscillations during a long outage are
combined. Accepted retries survive a backend restart while that Redis state
survives. Each transition carries a sequence; the alert transaction rejects older
or already accepted sequences per rule and check, including a late old publisher.
Removing an organization from the eligible rule list
clears its pending state. A failed Redis or database reading is unknown, not
recovery. Counter resets use the activity observed after the reset; activity
erased by a reset cannot be reconstructed.

Before Redis accepts a sample, its retry buffer is process-local. Redis-disabled
mode also has only process-local retries and logs that limit at startup. Neither
case guarantees recovery after a backend crash. Redis persistence and backups
still determine survival of a Redis failure. If retry state is missing while
database publication cursors exist, publication stops with an error instead of
reusing old sequence numbers. Restore a consistent Redis/database backup pair;
do not delete the cursors to make the error disappear. See the
[recovery design](../internal/decisions/system-health-retry-persistence.md).

The six loss and slow-authorization counters used by these checks keep recording
in Light and Off modes. Detailed optional metrics still follow their collection
level. RPC and initialization failure thresholds use failed outcomes divided by
all completed outcomes; charts labelled `/min` retain their rate units.

### RPC Error Ring Buffer

At Tier 2+, the backend maintains a ring buffer of the last 50 RPC errors. Each entry contains:

- `ts`: Timestamp of the error
- `method`: The RPC method that failed
- `error`: The error message

These are displayed in a collapsible "RPC Errors" panel in the log page, sorted by time with the most recent first. This helps identify recurring RPC failures without having to search through log output.

### Device Init Failure Log

At Tier 2+, the backend maintains a ring buffer of the last 50 device initialization failures. Each entry contains:

- `ts`: Timestamp of the failure
- `shellyID`: The Shelly device ID that failed to initialize
- `error`: The error message

These are displayed in a collapsible "Init Failures" panel. This is particularly useful for diagnosing devices that repeatedly fail to connect or initialize.

### Export Debug Report

The "Export Report" button in the toolbar generates a comprehensive JSON debug dump that combines:

- **Backend debug report**: Fetched from `/health/debug-report`, includes server-side metrics, configuration, and state
- **Frontend metrics**: Current RPC timings ring buffer, WS message rate, pending RPC count, and current OBS level
- **Filtered logs**: All currently displayed logs as text (respecting active filters and search)
- **Browser info**: User agent, current URL, and ISO timestamp

The report is downloaded as `debug-report-<timestamp>.json`. This is useful for filing bug reports or sharing diagnostic information with support.

### DB Connection Pool Stats

The `dbPool` module reads an immutable statistics snapshot from the shared
PostgreSQL pool and reports only:

- `total`: Total number of connections in the pool
- `idle`: Number of idle (available) connections
- `waiting`: Number of queued requests waiting for a connection

The Prometheus names are `fm_db_pool_total`, `fm_db_pool_idle`, and
`fm_db_pool_waiting`. Fleet does not expose the pool, clients, credentials, or
query methods through observability.

Stored procedures and plain SQL (`queryRows`, SQL transactions, exports) use
this one pool, so `fm_db_pool_*` covers all of them. There is no separate
query pool and no `fm_db_query_pool_*` series any more. The outbox pool for
graphile-worker reports as `fm_db_outbox_pool_*`. The shared pool also
exports, read at scrape time:

| Metric suffix | Meaning |
|---|---|
| `_waiting_foreground`, `_waiting_background` | Checkouts waiting, in the priority gate or in pg-pool's queue, by priority |
| `_checked_out_foreground`, `_checked_out_background` | Connections handed over and not yet back, by the priority of the call that holds them |

`_idle` has no priority: an idle connection belongs to nobody. `_total` minus
`_idle` is higher than the two `_checked_out_` gauges together while new
connections are still opening.

These stats appear automatically in the Modules grid at Tier 1+. A short
waiting spike during device admission is different from sustained waiting
during settled traffic. Review `FM_DB_CONNECTIONS` only when repeated samples show
waiting together with no idle connections and slower database-backed requests.
See [tuning.md](../public/reference/tuning.md) for the pool-sizing rule.

### Database call phases

`fm_db_duration_seconds_total` is one number per call: from the call until the
caller resumes. It hides whether the time went to waiting for a connection, to
PostgreSQL, or to a busy event loop. With `FM_DB_TIMING_DETAIL=true` and level
2 or higher, every call is also split into phases. Off by default; the cost is
in [tuning.md](../public/reference/tuning.md#fm_db_timing_detail).

| Metric | Labels |
|---|---|
| `fm_db_call_phase_seconds` | histogram; `method`, `priority` (`foreground`, `background`), `path` (`procedure`, `sql`), `phase` |
| `fm_db_calls_in_flight` | gauge; `method`, `priority`, `path`: calls started and not finished |

`path` names the call path, not a pool: `procedure` is a stored procedure,
`sql` is plain SQL (queryRows and SQL transactions). Runs recorded before the
rename used `pool` with `main` and `query`.
Both paths wait at the same gate for the same connections.

A wait ends at the handover: the moment the gate gives the permit, pg-pool
gives the connection, or pg reads the reply. That moment is recorded in the
same tick, before any other queued work runs. The waiting code runs again later,
when the event loop gets to it. That gap is `resume_delay`, so a busy Fleet
does not show up as a lack of connections.

Phases, in order:

| `phase` | Starts at | Ends at |
|---|---|---|
| `gate_wait` | call start | the priority gate (`FM_DB_FOREGROUND_RESERVE`) gives the permit, or times out |
| `checkout_wait` | the call resumes with the permit | pg-pool hands over a connection (includes opening a new one) |
| `query` | the call resumes with the connection and sends the statement (inside a transaction: statement start) | pg reads the reply and calls back |
| `resume_delay` | each handover above | the waiting code runs again; the gaps after the gate, the checkout and the reply, added up |
| `result_handling` | the first reaction to the reply | the caller's code runs again |
| `hold` | pg-pool hands over the connection | the connection is back in the pool |

Except `hold`, the phases do not overlap and leave no gap. For a single call,
`gate_wait + checkout_wait + query + resume_delay + result_handling` is the
whole call. That is about the span `fm_db_duration_seconds_total` times for a
stored procedure, and for `postgres.queryRows` for a raw query; the older
metric also counts the few microseconds before the timing starts. `hold`
overlaps the others: for a single call it covers `query` and part of
`resume_delay`; for a transaction it covers every statement in it. Never add
`hold` to the rest.

Limits:

- pg reads a reply only when the loop polls the socket. If the loop is busy
  while PostgreSQL answers, that wait is inside `query`. Compare `query` with
  `pg_stat_statements` and the loop window for that part.
- `resume_delay` covers only the gaps after a handover. On failure (gate
  timeout, failed connect) only the waits are recorded.

`method` values:

- A stored procedure keeps the name used by `fm_db_*`, for example
  `device.fn_fetch`.
- A `queryRows` call is `sql:<file>.<function>` of the code that called it, or
  `sql:<file>:<line>` for an unnamed function. The name comes from the call
  stack, not from the SQL text. Lines are lines of the running JavaScript.
- A transaction is `tx:<file>.<function>` of the code that opened it. It has
  `gate_wait`, `checkout_wait`, `resume_delay` (after the gate and the
  checkout) and `hold`; its statements are timed under their own `method`
  with `query`, `resume_delay` (after the reply) and `result_handling` only.
- After 200 methods (`FM_OBS_LABELED_SERIES_PER_NAME_MAX`), new ones count as
  `other` and one warning is logged.

Failed calls are timed too. A gate timeout has only `gate_wait`; a failed
connect has `gate_wait` and `checkout_wait`. Not timed: `withPooledClient`
(export streams), the `BEGIN`/`COMMIT` statements themselves (they are inside
`hold`), the outbox worker pool, and the startup procedure catalog read.

How to read it:

- `gate_wait` high, `checkout_wait` low: too many calls for the permits. Cut
  calls or raise permits. Check `_checked_out_` at the same time: permits
  in use with connections idle point at the gate, not the pool size.
- `checkout_wait` high: new connections are slow, or the idle timeout closes
  them between bursts.
- `resume_delay` high: Fleet itself is busy. The permit, connection or reply
  was ready and the code waited for its turn on the event loop. More
  connections do not help; less work per tick does.
- `query` well above `pg_stat_statements` mean time while the loop window is
  busy: the reply waited in the socket for the loop to poll it (see Limits).
- `hold` far above `query` for a transaction: application work between its
  statements.

### Pool gate occupancy and connection churn

A gauge read every 10 s misses short spikes. These series are sums or window
peaks kept inside Fleet, so a scrape at any interval loses nothing.

- `fm_db_gate_in_use_seconds_total{pool,in_use}`: seconds the shared-pool gate
  spent with that many permits in use. The rate per `in_use` value is the share
  of time at each level; `in_use` = pool size minus the reserve is "full for
  background".
- `fm_db_gate_wait_with_room_seconds_total{pool,priority}`: seconds a priority
  had a waiter while a connection it may use was free. Background should stay
  at 0. Foreground grows when background is due and users wait for a release.
- `fm_db_gate_workload_held_seconds_total{pool,workload,share}`: connection
  seconds one labelled kind of work (`alert`, `energy`, `em-sync`, `rollup`)
  held. The rate is the average number of connections it held. `share` is
  `guaranteed` (within its cap) or `borrowed` (above its cap, on idle
  connections). Unlabelled work, user requests included, is not listed.
- `fm_db_gate_workload_grants_total{pool,workload,share}`: connections the gate
  granted to that kind, split the same way.
- `fm_db_pool_connections_opened_total{pool}` and
  `fm_db_pool_connections_closed_total{pool}`: connection churn for `shared`
  and `outbox`. pg-pool closes a connection after 10 s idle.
- `fm_db_calls_holding_peak{method,priority,path}`: the most connections that
  method held at once in the last complete 10 s window (wall-clock aligned).
  Needs `FM_DB_TIMING_DETAIL`.

Each kind's cap is its guaranteed share. Em-history never passes its cap, so
N processes hold at most N x `FM_DB_EMHISTORY_MAX_CONNECTIONS` for history.
Em-sync may also borrow: past its
cap it takes a connection only when no user request and no other work within
its own share is waiting, never from the foreground reserve, and at most every
background connection but one (pool size minus reserve minus 1; 4 on a
6-connection pool with a reserve of 1). While other work waits, em-sync gets
no new connection until it is back under its cap, so borrowed connections go
back to users as em-sync calls finish. Running queries are never stopped. This
is the work-conserving model of cgroup v2 weights and Kubernetes requests:
spare capacity is lent, a busy neighbour takes it back. Other kinds stay at
their cap. A rising `share="borrowed"` rate with flat
`fm_db_gate_wait_with_room_seconds_total{priority="foreground"}` means the
lending is free; if foreground waits grow with it, look at statement time.

PostgreSQL sees the pools as `application_name` `fleet-shared` and
`fleet-outbox`, so `pg_stat_activity` samples split by pool.

### Alert fire batches

Alert fires are written by one writer per process. Fires that arrive within one
tick (`FM_ALERT_FIRE_BATCH_TICK_MS`) commit in one transaction, up to
`FM_ALERT_FIRE_BATCH_MAX_ROWS`.

| Metric | Type | Meaning |
|---|---|---|
| `fm_alert_fire_batch_rows` | histogram | Fires in one batch transaction attempt (split retries included) |
| `fm_alert_fire_batch_flush_seconds` | histogram | Time one batch transaction took, connection wait included |
| `fm_alert_fire_batch_flushes_total{outcome}` | counter | Batch transactions, `committed` or `failed` |
| `fm_alert_fire_batch_split_retries_total` | counter | Failed batches retried as two halves |
| `fm_alert_fire_queue_wait_seconds` | histogram | Time a fire waited in the queue before its batch started |
| `fm_alert_fire_queue_depth` | gauge | Fires waiting now |
| `fm_alert_fire_flushes_in_flight` | gauge | Batch transactions running now (at most 2) |

How to read it:

- Commits per second: `rate(fm_alert_fire_batch_flushes_total{outcome="committed"}[1m])`.
  Fires per attempt: `rate(fm_alert_fire_batch_rows_sum[1m])` divided by
  `rate(fm_alert_fire_batch_rows_count[1m])`.
- `fm_alert_fire_queue_wait_seconds` near the tick is normal. Well above it
  means batches wait for a connection or for the batch before them.
- `fm_alert_fire_batch_flush_seconds` p99 above the tick means batches take
  longer than they collect; see the revisit triggers in the decision.
- Split retries should be rare. Each one is a failed batch: a fire the
  database refused, or a deadlock between the two batches that may run at once.
  The fire that fails alone still counts in `alert_fire_failed{stage}`.
- The batch transaction is timed as `tx:AlertEngine.writeFireBatch` in the
  database call phases above.

### Access rebuild and planner statistics

Access checks rebuild an organization's group, place and tag index from four
reads: `fn_device_memberships`, `fn_group_device_memberships`, the place tree
and the group place assignments. After a bulk load the tables have no row
counts, so PostgreSQL plans a nested loop and one read takes about 0.5 s until
autoanalyze runs. Fleet runs `ANALYZE` on those tables itself (see
[Statistics after a bulk load](#statistics-after-a-bulk-load)). These series
show whether it worked.

| Metric | Type | Meaning |
|---|---|---|
| `fm_authz_rebuild_query_seconds{query}` | histogram | Wall time of one rebuild read; `query` is `device_memberships`, `group_device_memberships`, `location_parents` or `group_location_assignments` |
| `fm_authz_rebuild_slow_total` | counter | Rebuild reads slower than `FM_AUTHZ_REBUILD_SLOW_MS` (default 100) |

- Slow share: `rate(fm_authz_rebuild_slow_total[5m])` against
  `rate(fm_authz_rebuild_query_seconds_count[5m])`.
- p95 per read: `histogram_quantile(0.95, sum by (le, query) (rate(fm_authz_rebuild_query_seconds_bucket[5m])))`.
- A rebuild that is slow only once after an import or restore is normal. A
  steady slow rate means the statistics are old: check
  `last_analyze` and `last_autoanalyze` in `pg_stat_user_tables` for
  `device.list`, `organization.group_members`, `organization.location_assignments`,
  `organization.locations`, `organization.tag_assignments` and `organization.tags`.
- In-product alert: the `system_health` rule kind opens "Access checks are
  rebuilding slowly" when `FM_SYSTEM_HEALTH_REBUILD_SLOW_MIN` (default 10) or
  more slow reads happen in one health tick. The fix is to run
  `SELECT organization.fn_analyze_access_tables();` and check database load.

#### Statistics after a bulk load

PostgreSQL asks for `ANALYZE` after a bulk load or a restore. Fleet does it at
these points, all through `organization.fn_analyze_access_tables`:

- Device admission from the waiting room (inline accept, bulk accept job and
  accept by id), `Group.AddMembers`, `Tag.Assign` and `Location.SetAssignments`,
  when one call touches at least `FM_DB_ANALYZE_AFTER_BULK_ROWS` rows
  (default 1000; 0 turns it off). Smaller changes are left to autoanalyze.
  Concurrent large calls in one process share one run. A failed `ANALYZE` is
  logged and never fails the call.
- Start-up, after migrations: any of the six tables that holds rows but has no
  statistics is analyzed. This covers a database restored from a dump and
  tables filled by a data migration.
- Migration `20197_access_tables_autoanalyze` lowers the autoanalyze
  trigger on the six tables to 2 percent of rows (5 percent on `device.list`,
  which takes snapshot updates all day) plus 50. This is the safety net for
  any write path not listed above, such as direct SQL.

Not covered on purpose: the demo and test seed scripts under
`deploy/scripts/common/seed*`. They run before any user traffic.

### Event loop window

At level 1 and up, each `/metrics` scrape reads the loop utilization since the
previous scrape and starts a new window. With `FM_DB_TIMING_DETAIL=true` it
also reads a 1 ms resolution delay histogram and resets it. Use one scraper;
a second one splits the windows. Node drops the first delay sample after a
reset, so the delay of the scrape's own tick is not in the next window;
utilization still counts it.

| Metric | Type | Meaning |
|---|---|---|
| `fm_event_loop_window_seconds` | gauge | Window length |
| `fm_event_loop_window_utilization` | gauge | Share of the window the loop was busy (0-1) |
| `fm_event_loop_active_seconds_total` | counter | Busy time since start; `rate()` gives utilization for any range |
| `fm_event_loop_idle_seconds_total` | counter | Idle time since start |
| `fm_event_loop_window_delay_seconds{percentile}` | gauge | `0.5`, `0.99`, `1.0` (max) delay in the window; detail only |
| `fm_event_loop_delay_samples_total` | counter | Delay samples counted at each scrape; detail only |
| `fm_event_loop_delay_sample_seconds_total` | counter | Sum of those samples; detail only |

The older `fm_event_loop_delay_seconds` stays as it was: 20 ms resolution,
never reset, so its percentiles describe the whole process life.

In-flight work per subsystem (alert engine, journal, persist, energy, BLU,
status, sensor) is not a separate metric. It would need a tag where each
subsystem starts its work, including the device status and persist paths.
Group `fm_db_calls_in_flight` by `method` instead: procedure schema names and
`sql:<file>` labels map to subsystems.

### Sweep alert read batches

Successful per-device sweep evaluations check for old evaluation-error alerts
through a tenant/rule-local batch reader. Online devices also use this reader
to check for old offline alerts; each offline alert is cleared before that
device's evaluation-error cleanup. It groups only already-requested
fingerprints after asynchronous preparation finishes within the existing
bounded sweep batch, then dispatches up to 32 unique fingerprints per statement.
Identical keys share a read only while that read is still queued. Requests made
after submission get fresh statements; completed batch results are not cached.
Alert transitions retain the configured sweep concurrency. Checks that must
clear an alert before firing another remain in their original evaluation order.
The reader also supports next-microtask dispatch for immediate callers. No new
timer or worker queue is added.

At Tier 2+, the existing `fm_internal_events_total{event="..."}` family exports:

- `alert_read_batch_queries`: statements submitted by the sweep batch reader.
  A single ready fingerprint uses the canonical scalar lookup; two or more use
  the batch lookup. SQL method counters distinguish these calls.
- `alert_read_batch_fingerprints`: fingerprints submitted in those statements.
- `alert_read_batch_errors`: failed or invalidated batches.
- `alert_read_batch_queue_wait_seconds_total`: summed wait before submission,
  across all requested fingerprints.
- `alert_read_batch_read_seconds_total`: summed statement-call duration,
  including waiting in the existing database pool.

Use counter differences over the same interval. Fingerprints divided by queries
gives average batch size. Queue-wait seconds divided by fingerprints gives
average added wait; read seconds divided by queries gives average read duration.

The `fm_internal_values{metric="..."}` family exports
`alert_read_batch_queued`, `alert_read_batch_oldest_queued_seconds`,
`alert_read_batch_last_size`, `alert_read_batch_last_queue_wait_seconds` and
`alert_read_batch_last_read_seconds`. Queue gauges update when requests are
queued, submitted or cancelled. The last-value gauges describe one batch, not
an interval maximum. A periodic scrape may miss a short queue.

Compare these signals with shared and outbox pool waiting, sweep completion
duration, rule evaluation wait and completed-device counters. A smaller pool
queue alone is not proof of less work or faster completion. Batch failures
reject all waiting callers; rule invalidation and shutdown reject outstanding
reads. The existing sweep deadline still allows started evaluations to finish.

### Sweep pacing

The scheduled sweep spreads each tick's batches over a window of
min(`FM_ALERT_SWEEP_INTERVAL_SEC`, `FM_ALERT_SWEEP_MAX_DURATION_MS`) / 2,
12.5 s by default, paced to the size of the previous tick. The first tick
after start runs unpaced. `fm_internal_values{metric="..."}` describes the
last tick: `alert_sweep_duration_seconds`, `alert_sweep_db_calls` (calls
through the main and query pools, not the job queue),
`alert_sweep_rows_read` (presence, BLU and snapshot rows),
`alert_sweep_units` (paced work units) and `alert_sweep_pace_wait_seconds`.
`alert_sweep_org_failures` counts orgs whose sweep failed while the others ran.

`alert_fire_failed{stage="prepare|write|route|record"}` counts fires whose alert
transaction failed and rolled back, on both the event path and the sweep.
Stage is the step that threw: the reads before the transaction, the alert and inbox write, the delivery routing,
or the notice-time record. The error is logged at error level by the caller.
A rise means alerts are not being stored or sent; alert on any sustained
increase.

### EM rollup work and backlog health

Raw retention is configured through `device_em.fn_configure_stats_retention`.
The effective interval lives in `device_em.stats_retention`; the scheduled
`job_retain_stats` reads that row and has no duplicate interval in its job
configuration. The installer passes `EM_STATS_RETENTION` to the same function.
The database runtime panel reads that effective interval.

Migration 20055 preserves the existing guarded job's interval. It removes the
ordinary raw retention policy that could bypass pending work. Configuration
reapplication keeps one guarded job and preserves its schedule and enabled state.
Cleanup protects the earliest pending data time and waits for active raw writes
and both projection writers. It records actual removed chunk ranges in
`device_em.stats_expiry` in the same transaction. Rollback preserves that evidence.
This coordination alone does not establish complete input for a later replay.

Migration 20057 keeps unsafe historical replacements in the existing
`rollup_dirty` queue with `blocked_at` and `blocked_reason`. The ready indexes
exclude held keys; new input reactivates its key through the existing marker
update. Scoped report-pending checks still include held work; the oldest
queue age counts due keys only (see below). Strict reports cannot treat held
work as complete.

`energy_15min.source_kind` records the selected source and `source_expiry_id`
records the last overlapping raw expiry seen by the calculation. Existing
rows keep unknown provenance. After expiry, a source change, or unknown saved
history, replacement requires consistent synced intervals covering the whole
bucket. An empty read never deletes a saved total. Gaps, unknown intervals and
conflicts preserve the old result and remain pending. Ordinary initial partial
projections retain their existing behavior; provenance is not a completeness
flag. The worker, direct writer and missing-history backfill share the same
calculation and replacement checks.

`fm_em_rollup_blocked_total` counts attempts that held a key. It is not the
current held queue size. Inspect the database reasons and the held gauges;
held work needs source recovery and may keep raw retention from advancing.
Do not clear markers or move sync progress forward to hide it.

`fm_em_rollup_last_success_timestamp_seconds` records a valid worker result,
including an empty queue. `fm_em_rollup_last_progress_timestamp_seconds` changes
only when a batch completes work. Compare both with backlog count and oldest
age; a recent empty poll does not prove that pending work completed.
The existing backlog count is PostgreSQL's live-row estimate. Its zero value
does not prove the queue is empty. Oldest age reads the actual oldest due marker;
acceptance tests separately count committed queue rows exactly.

The worker rejects missing, invalid, negative or fractional completion counts.
Backlog reads must return a valid count and age together. A failed read keeps
the previous values and sets `fm_em_rollup_health_valid` to zero. Use
`fm_em_rollup_health_last_success_timestamp_seconds` to detect stale readings.
Do not interpret a failed health read as an empty queue.

At Tier 2+, `fm_em_rollup_failures_total` counts failed work attempts and
`fm_em_rollup_health_failures_total` counts failed or invalid backlog reads.
A health read failure does not turn a committed batch into a failed batch.
The designated observer still checks backlog after a failed work attempt,
at the existing health interval, using the existing database pool.

Repeated work failures use exponential delay with jitter, starting at
`FM_EM_ROLLUP_POLL_MS` and capped by `FM_EM_ROLLUP_IDLE_POLL_MAX_MS`.
A successful work call resets that delay. Successful nonempty batches continue
without a sleep. Shutdown cancels an idle or retry sleep and waits for any
database call already running to finish.

#### Due, scheduled, held and abandoned rollup work

An EM meter's 15-minute bucket is computed once, when it closes. A record write
queues its open bucket as scheduled: not due until the bucket ends plus
`FM_EM_ROLLUP_CLOSE_GRACE_MS`, or earlier when the channel's sync bookmark
passes the bucket end. A late record makes its key due after
`FM_EM_ROLLUP_LATE_DEBOUNCE_MS`. Live (PM, BLU) keys are due at once. Readers
add the records of buckets not yet computed, so scheduled work is normal
waiting, not lag.

`fm_em_rollup_dirty_buckets` is the table estimate of every queued key:
scheduled, due, held and abandoned. `fm_em_rollup_oldest_dirty_age_seconds` is
the age, since first marked, of the oldest due key (not held, due time
reached). Scheduled and held keys do not count in it; they have their own
gauges below. An EM key becomes due when its bucket closes, so its age then
already includes the bucket's 15 minutes. Both stay for existing dashboards.
The same health read (`device_em.fn_rollup_backlog_stats`) also reports the
work split by state:

| Metric | Meaning |
| --- | --- |
| `fm_em_rollup_ready_buckets` | Due keys the worker can compute now. Table estimate less the exact held, abandoned and scheduled counts, so it stays cheap during catch-up |
| `fm_em_close_oldest_cursor_age_seconds` | Seconds since the oldest EM channel close cursor. The write call closes blocks as its watermark moves; the rollup worker sweeps silent channels |
| `fm_em_close_channels_behind` | EM channels whose close cursor is behind the close grace. Their past blocks are not built yet; readers add them from raw |
| `fm_em_rollup_ready_oldest_age_seconds` | Seconds the oldest due key has waited since it became due. For a live key that is since it was first marked; for an EM record key, since its bucket closed or its late debounce ended. This is the worker lag |
| `fm_em_rollup_scheduled_buckets` | Keys not due yet: open EM buckets waiting for their close, and late keys inside their debounce |
| `fm_em_rollup_held_buckets{reason}` | Held keys inside the correction window, by `missing_input`, `conflicting_input` or `incomplete_history` |
| `fm_em_rollup_held_oldest_bucket_age_seconds{reason}` | Age of the oldest held bucket time, by reason |
| `fm_em_rollup_abandoned_buckets{reason}` | Keys set aside after the correction window with their raw rows copied, by reason |

Each known reason is exported every read, with 0 when it has no keys.

`fm_em_rollup_completed_keys_total{source_kind}` counts keys the worker
computed and saved, by the source the saved bucket came from: `em_sync` (the
meter's own 1-minute records) or `live`. With close-once an `em_sync` key is
normally computed once per bucket, plus once per late correction. A rate above
one per EM key per 15 minutes shows recomputes beyond the one at close.

The counter has no device-type label: the rollup queue key holds only device,
channel, tag, domain and phase, so the component kind and the model are not in
the claim result.

Alert on `fm_em_close_oldest_cursor_age_seconds` well below the raw retention
interval (raw is kept until the cursor passes it, so a stuck sweep holds
retention for the whole database), on `fm_em_close_channels_behind` above zero
for longer than an hour, on `fm_em_rollup_ready_oldest_age_seconds` well below
the raw retention interval, and on `fm_em_rollup_held_buckets` above zero for longer than a day.
A rising `fm_em_rollup_abandoned_buckets` means buckets went past
`FM_EM_HELD_CORRECTION_DAYS` without a fix.

A held key older than `FM_EM_HELD_CORRECTION_DAYS` (default 7) is abandoned by
the raw retention job: its raw rows are copied to
`device_em.rollup_held_evidence`, the key is recorded in
`device_em.rollup_abandoned`, and `rollup_dirty.abandoned_at` is set. Abandoned
keys no longer hold back raw retention. New input for the key clears the mark
and the key is computed again. The job abandons in steps of 1,000 keys, each
committed before the raw table lock is taken.

Retention takes its raw table lock with a 2 s `lock_timeout`, up to 6 times,
5 s apart, so a long writer can no longer queue every raw insert behind it.
When every attempt times out the run fails with `STATS_RETENTION_LOCK_BUSY`
(SQLSTATE 55P03) and the job retries on its next run.

Strict reports (`require_complete_data`) wait only for ready work in their
period. Held or abandoned work in the period fails at once with domain error
1402 (`EnergyHistoryIncomplete`); `data.details` lists held and abandoned keys
by reason.

The em-sync drainer and the rollup worker run under their own shared-pool
caps, `FM_DB_EMSYNC_MAX_CONNECTIONS` and `FM_DB_ROLLUP_MAX_CONNECTIONS`
(default 1 each), like live energy saves. Em-sync may borrow idle connections
above its cap (see Pool gate occupancy). See the tuning reference.

### Shared Energy.Query answers

`fm_internal_labeled_events_total{event="singleflight_dedup_hits"}` with
`"label":"energy-query"` counts calls that joined an identical call already
running in the same process.
`fm_energy_query_cache_total{outcome}` counts finished windows by outcome:
`hit` (served from Redis), `stored`, `unsettled` (queued, open or with a gap,
so computed), `not_kept` (the answer carried an open gap),
`too_large` (over 300 rows), `timeout` (a Redis call took over 250 ms or the
settle read over 2 s, so computed) and `error` (Redis or the settle read
failed, so computed). A `timeout` or `error` logs at most one warning per
outcome a minute, with the count since the last one.
`skipped` counts a call that never looks for a kept answer, with `reason`:
`projected_samples` (a custom device role in scope is materialized or derived,
so it reads projected samples no revision follows; the call is still shared
in the process), `injected_readers`, `no_org`, `cross_org`, `priced`,
`no_energy_tag`, `raw_bucket`, `ttl_off`, `untracked` (revision
tracking not started, for example Redis disabled) or `open_window`.

The kept-answer lookup reads Redis only: the organization's revision, the
database revision and the kept entry. The caller's scope is resolved and its
rights checked before it (the `authorize` step), and that can read the
database: `device.fn_resolve_scope` for a scope, the group members for a
group, and the device id lookup, which each process caches. In one measured install (one tenant,
3,502 devices) those two database functions took about 2 ms and 6 ms on the
server. A call with a custom device also reads that device's
bindings first, because the key holds the bindings and source rights the
caller may read; a changed binding is a new key. Only a miss runs the settle
read (`device_em.fn_energy_window_settled`), before the answer is read, over
the scope and every source device a custom device reads. A meter that has
not uploaded past the window does not hold it: its later upload replaces the
organization's revision. The close sweep's cursor still holds it, since the
sweep builds 15-minute blocks without a revision change; the sweep moves the
cursor of an offline channel too (one measured install: 0 of 3,218 channels
more than 1 hour behind, 3,029 of them with no record in the last hour).

Late EM records and commodity repairs replace the organization's revision in
Redis. Every other write to `device_em.stats` or `device_em.energy_15min`,
and a restore through the backup scripts, send `NOTIFY fm_energy_revision`
with an empty payload, which replaces the database revision for every
tenant. Any writer that opens, reopens or moves a gap in
`device_em.em_incomplete_range` sends the gap's organization as the payload,
which replaces that organization's revision only; history imports open gaps
many times a minute (one measured install: about 23 such transactions a
minute).
Each Fleet process listens on its authz listener connection, acts on every
message, and replaces the database revision on every connect, since messages
sent while no process listened are lost.

Accepted limit: every replacement is best effort and never fails the write.
When it does not land, kept answers can lag the write by up to
`FM_ENERGY_QUERY_CACHE_TTL_SEC`. That happens when the device organization
lookup takes over 1 s, a Redis write takes over 250 ms or fails, or no Fleet
process listens to the database when the write commits (also when a
`LISTEN` fails on a live connection: it is logged and retried on the next
connect). A failed Redis write
or lookup counts in
`fm_internal_labeled_events_total{event="best_effort_failed_total"}` with
`"label":"energy-revision"` and logs at most one warning per failure kind a
minute.

### EM History Sync Diagnostics

These metrics separate exact cursor lag from the configured tolerance used to
decide whether a channel is caught up. They do not change the existing raw lag
metrics.

| Metric                                       | Meaning                                                                                  |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `fm_em_sync_caught_up_slack_seconds`         | Configured lag threshold at or below which an EM channel is considered caught up         |
| `fm_em_sync_channels_beyond_caught_up_slack` | Tracked EM device channels whose raw cursor lag is greater than the configured threshold |

Push delay and the push buffer. Pushed records wait in the Redis push buffer;
pulled history pages go to PostgreSQL directly:

| Metric | Meaning |
| --- | --- |
| `fm_em_sync_push_delay_seconds{model}` | Histogram of the time from the end of a pushed EM record to its receipt. `model` is the device's own app code (for example `Pro3EM400`, `MiniEMG4`), stripped to letters, digits, `.`, `_` and `-` and cut at 32 characters; `unknown` when the device reports none. Only meters with `emdata` or `em1data` components push, so the series count is the number of EM product codes in the fleet |
| `fm_em_sync_buffer_depth` | Entries in the EM push buffer (Redis stream), read each sync tick. One entry is one pushed record. This is the stream length, not the pending count |
| `fm_em_sync_buffer_bytes` | Bytes the push buffer counts: its entries plus the key lists they refer to. Counted in the same Redis script that adds or deletes entries, so it is exact. Redis memory is about 1.3x this |
| `fm_em_sync_buffer_max_bytes` | Configured byte budget (`FM_EMSYNC_STREAM_MAX_BYTES`). A push that would pass it is refused whole |
| `fm_em_sync_catchup_high_water_percent` | Percent of the byte budget at which history pulls pause |
| `fm_em_sync_pull_pause_age_seconds` | Oldest-entry age at which history pulls pause (`FM_EMSYNC_PULL_PAUSE_AGE_MS`) |
| `fm_em_sync_buffer_capacity_rejected_total` | Pushes the buffer refused (byte budget or entry cap). The next pull of that meter fills the minutes |
| `fm_em_sync_pull_paused{reason}` | 1 while catch-up pulls are held. `reason` is `bytes` (push buffer at the high-water mark), `age` (oldest push entry too old) or `disk_full` (a history write failed with SQLSTATE 53100; held for `FM_EMDATA_FAIL_BACKOFF_MAX_S`, keep-pace floor passes included) |
| `fm_em_sync_push_refused_total{reason}` | Live EM record pushes not stored: `component`, `not_queued` (meter not in the sync queue), `other_device_id`, `method`, `channel`, `data` (not record blocks), `buffer` (push buffer refused); the next pull fills them |
| `fm_em_sync_pull_pauses_total{reason}` | Pull passes that stopped before their next page: `pool` (database pool busy), `latency` (live writes slower than their target), `bytes` or `age` (push buffer), `disk_full` (database disk full) |
| `fm_em_sync_live_write_p95_seconds{source}` | p95 of the last 30 s of live database writes the catch-up brake reads: `status` (status writes) or `em` (live and pushed meter record writes). Not set while the window holds fewer than 40 writes |
| `fm_em_sync_catchup_limit` | Most catch-up passes the latency brake allows now. Equals `FM_MAX_CONCURRENT_EM_SYNCS` while live writes are calm. Near 0 for good while the p95 is above target with no real slowdown means the target is below this database's calm write time |
| `fm_em_sync_slot_limit` | Sync slots this process may fill now. Starts at `FM_MIN_CONCURRENT_EM_SYNCS`, grows one per tick while devices are held with `slots_full` and both live write p95 values are measured and under 80% of target, halves what runs (at most once per 30 s, never below the floor) when a p95 is above target or the pool has waiters, and never passes `FM_MAX_CONCURRENT_EM_SYNCS`. The channel cap and the catch-up reserve scale with it |
| `fm_em_sync_slot_limit_changes_total{direction}` | Changes of `fm_em_sync_slot_limit`, `up` or `down`. `down` rising every 30 s while `up` rises between means the limit saws at the edge of the database |
| `fm_stream_drain_step_seconds{stream,step}` | Time of each step of a Redis stream drain cycle: `read` (includes the block wait while the stream is empty), `coalesce` (decode and group entries), `write` (one per batch, so several per cycle), `ack` (acknowledge and delete). A drainer that falls behind with a short `write` sum spends its cycle in the other steps |
| `fm_em_sync_pull_history_seconds_total` | Seconds of meter history the fetched pages cover. Divided by the seconds passed and by the channels pulling, it is the sync speed against real time: above 1 a channel gains on its meter, below 1 it falls toward deletion |
| `fm_em_sync_live_writes_total{source}` | Live database writes timed for `fm_em_sync_live_write_p95_seconds`: `status` or `em` (live and pushed meter record writes, not pulled history). A p95 needs 40 of them in 30 s; `rate(...[5m]) * 30` below 40 means that p95 stays unset and the slot limit cannot grow |
| `fm_em_sync_slot_limit_holds_total{reason}` | Scheduler ticks that added no slot: `pool_waiting` or `latency_high` (a cut, or the 30 s after one), `latency_unknown` (a live write p95 has fewer than 40 writes in its window), `no_demand` (no device held for a slot), `admission_waiting` (pages or writes wait for pull admission), `at_max`. A limit stuck at the floor with `latency_unknown` rising means a p95 never fills |
| `fm_em_sync_floor_overrides_total{reason}` | Catch-up passes run past a brake to keep pace with meter deletion (meters within a day of it): `buffer`, `pool`, `latency`, `slots` (past the slot limit or the reserve, with the latency brake not limiting) or `cluster`. Rising for long means the brakes hold history back and only the floor keeps it |
| `fm_em_sync_floor_demand_passes` | Catch-up passes needed to keep pace with deletion: 2 x the sum, over meters within a day of deletion (running ones too), of seconds per page / (60 x records per page), each meter from the moving average of its measured pages (2.1 s and 13.8 records until its first page) |
| `fm_em_sync_floor_capacity_passes` | Passes the floor may use: the catch-up reserve plus the room up to `FM_MAX_CONCURRENT_EM_SYNCS` (live keeps the slot limit minus the reserve), and at most the page places of `FM_EMSYNC_PULL_MAX_HELD_BYTES` (5 MiB each) less `FM_EMDATA_CATCHUP_SHARE_PCT` of them for live. Demand above it means history is being lost at the meter edge |
| `fm_em_sync_floor_shortfall_passes_total` | Floor passes missing beyond the floor capacity, added once per sync tick (no labels). Alert on any increase: raise `FM_MAX_CONCURRENT_EM_SYNCS` or `FM_EMSYNC_PULL_MAX_HELD_BYTES`, or add a process |
| `fm_em_sync_catchup_cluster_full_total` | Catch-up passes queued again because `FM_EMSYNC_CATCHUP_CLUSTER_CAP` was full |
| `fm_em_sync_held_total{lane,reason}` | Due devices the sync tick did not dispatch, added once per device per tick (about one a second each), by the gate the scheduler named. Reasons are listed below the table |
| `fm_em_sync_held_devices{lane,reason}` | Due devices the last tick did not dispatch, by lane and reason |
| `fm_em_sync_pull_rows_written_total` | Raw rows history pulls wrote to PostgreSQL directly. Pulls never enter the push buffer |
| `fm_em_sync_pull_write_failures_total` | Pulled pages not stored. The pass stops and the page is pulled again later |
| `fm_stream_length{stream="em-sync-buffer"}` | Same stream length, read by the stream health probe |
| `fm_stream_pending_entries{stream="em-sync-buffer"}` | Entries the drainer has read but not yet acknowledged |

Why a due EM sync device waits. The scheduler (`pickDueEmSyncDevices` in
`backend/src/modules/device/emSyncScheduler.ts`) takes the head of each
lane's queue and names one gate for every due device after it, in this order:

- `tenant_cap` (catch-up): a later meter of another tenant took the slot
  because this tenant already runs half the catch-up reserve.
- `channels_full`: the device fit the slot count but not the free channels
  (`FM_MAX_CONCURRENT_EM_SYNC_CHANNELS`).
- `buffer_paused` (catch-up): the push buffer is at its byte or age mark, or
  a history write found the database disk full.
- `pool_waiting` (catch-up): live work waits for a database connection.
- `brake_limit` (catch-up): the latency brake (`fm_em_sync_catchup_limit`)
  is reached.
- `slots_full`: every free sync slot (`fm_em_sync_slot_limit`) is taken.
- `reserved_for_catchup` (live): the free slot is owed to the catch-up
  reserve.
- `pool_hot` (catch-up): live took the slot because a busy pool halved the
  reserve.
- `catchup_reserve_full` (catch-up): live took the slot because running
  catch-up passes already fill the reserve.

A device not due yet is not counted. Meters within a day of deletion go past
the brakes on the keep-pace floor (`fm_em_sync_floor_overrides_total`).
| `fm_stream_oldest_age_seconds{stream="em-sync-buffer"}` | Age of the oldest entry still in the stream |

Data-loss warning. Each sync tick computes, for every channel in the sync
queue (a channel mid-pass too), when its meter deletes the next record Fleet
has not read: the bookmark plus the history the meter holds for that channel.
The held history is now minus the oldest record the meter lists, which
assumes the meter is full. A meter not yet full gets an early deletion time:
safe for the fetch order, but the counts below can include such meters. A
channel whose meter has not answered its record list uses the last held
history read, or 60 days before the first answer.

| Metric | Meaning |
| --- | --- |
| `fm_em_sync_oldest_time_left_seconds` | Least time left before a meter deletes a synced channel's next unread record. `0` once a record is past due. Not set while no channel has synced (JSON has no NaN for the debug report), so it reads `0` until the first synced channel, or keeps its last value |
| `fm_em_sync_channels_deleting_within{within}` | Synced channels whose next unread record is deleted within the window. `within` is `1h`, `1d` or `7d`; cumulative, so `7d` includes `1d` and `1h` |
| `fm_em_sync_channels_never_synced` | Channels in the queue with no synced record yet. Their oldest records sit at the deletion edge, so they are counted here and left out of the two above |

Alert guidance: warning when a channel has less than 1 day left
(`fm_em_sync_channels_deleting_within{within="1d"} > 0`), critical under
1 hour (`fm_em_sync_channels_deleting_within{within="1h"} > 0`). Alert on the
channel counts, not on the time-left gauge: an unset gauge reads `0` (no EM
meters, observability level 0, or before the first tick).

At Tier 2+, `fm_internal_events_total{event="..."}` also counts
`em_sync_push_batches` (Redis calls that added pushed records; pushes divided
by calls is the batch size) and `em_sync_pull_deferred` (pull passes that got
no page before their deadline because the em-sync connections were busy; the
device is queued again at once). `fm_internal_values{metric="..."}` reports
`em_sync_pull_pages_out` (fetches in flight plus fetched pages not yet
stored; a fetch reserves 5 MiB until its page arrives, a fetched page holds
its real size, so at most `FM_EMSYNC_PULL_MAX_HELD_BYTES` / 5 MiB fetches run
at once), `em_sync_pull_pages_waiting` (pulls waiting for room to fetch a page) and
`em_sync_pull_writes_waiting` (fetched page writes waiting for an
em-history connection; a free one takes many of them into one call).
Fetched pages wait in Fleet, not in the pool, so a long queue
there never shows as pool checkout timeouts.

### Redis at maxmemory

With `noeviction`, Redis refuses every command flagged `denyoom` once it is
over `maxmemory`: writes such as `XADD`, `SET`, `XGROUP CREATE` (even for a
group that exists) and `SUBSCRIBE`. Reads, `XREADGROUP`, `XACK`, `XDEL` and
`XAUTOCLAIM` still work, so draining a stream frees memory. Fleet keeps
serving: the web server starts, a stream consumer whose group exists drains,
and a leader lease is taken by a script flagged `allow-oom`. A consumer whose
group is missing, or a subscription Redis refused, retries in the background.
While anything retries, `GET /health/ready` reports `redis` as `degraded`
(readiness stays 200, Redis is not required) and `/health/full` sets
`degraded: true` with `redisWaiting`.

| Metric | Meaning |
|---|---|
| `fm_redis_stream_group_waiting{source}` | 1 while a stream consumer cannot read because its group is not set up; 0 once it is |
| `fm_redis_stream_group_setup_errors_total{source,reason}` | Failed group setups. `reason` is `oom` (Redis at maxmemory) or `error`. Each one is also logged at `error` |
| `fm_device_gui_revocation_subscribe_errors_total` | Failed subscriptions to device GUI session revocations. Until one succeeds, a session replaced on another instance stays open on this one |

Redis write lanes. Writes go through a bounded producer lane; a write over
the lane or connection limit is refused and counted in
`fm_redis_write_backpressure_rejected_total{lane}`, never in
`redis_cmd_errors_total`.

| Metric | Meaning |
| --- | --- |
| `fm_redis_write_pending_at_admit_commands{lane}` | Histogram of the writes in flight on a lane, this one included, each time a write is admitted (level 2 and up). Buckets are 1/8, 1/4, 3/8, 1/2, 3/4 and all of `FM_REDIS_WRITE_MAX_PENDING_COMMANDS` (64 to 512 by default), so both lane limits (half for stream lanes, all for the others) are bucket edges. Temporary until the write-limit decision. `backend/scripts/bench/redisWriteAdmitBench.ts` measured one observe alone at 0.11-0.13 microseconds and one whole admission at 7.4-8.3 microseconds (laptop, stand-in client) |
| `fm_energy_query_step_seconds{step}` | Histogram of the steps of one `energy.query`, always on. Each step is one sample per query; a step done in pieces is summed, and a step the query failed in still counts up to the failure. `authorize` (the scope rights check and resolving the caller's devices), `cache` (the Redis lookup of a kept answer, or the wait on an identical query already running; absent when sharing is off for the call), `read` (every read of the answer: custom-device sources, the settle read of a missed kept answer, gap tracking, open ranges, the totals or the shared totals-and-15-minute read, env readings, plus the pricing 15-minute read when it is not shared, and the metered-zero read of `Bill.Quote`), `serialize` (paging the rows and building the response object; JSON encoding in the transport is not in it). Priced queries add `tariffs` (the tariffs named in the request, then the assignment, tariff, live-price and block-history loads of the import and export plans), `merge` (the two energy tags joined per channel and bucket) and `price` (the tariff loop, including gas profile lookups). `Bill.Quote` and the cost alert record `tariffs`, `read`, `merge` and `price` per pricing call; the projection and carbon breakdown run `energy.query` inside and record its steps. The database part of `read` is also in `fm_db_duration_seconds_total{method=...}`, so read minus that is decode time. `deploy/tests/energy-query-profile.sh` and `deploy/tests/cpu-profile.sh` give the same split for one call on a server |
| `fm_energy_cost_day_read_total{path,reason}` | Summary pricing calls (`energy.query` `pricing.summaryOnly` and cost-budget alerts) by the path that answered: `stored` with reason `stored`, or `live` with `ineligible` (explicit tariff ids, capture hooks, gas or another commodity), `horizon` (the window starts within a day of the stored horizon, or the store has not started), `identity` (a tariff, assignment or zone changed and the job has not rebuilt yet; or two zones on one channel), `empty` (no stored day in the window), `edge` (the window is too short for a whole stored day), `skipped` (shadow mode only: the window ends after the close edge, so it is not compared). Counted only while `FM_ENERGY_COST_DAY_READ` is `shadow` or `on`. Inside a stored answer, block tariffs, custom devices, logged days and the open tail still price live |
| `fm_energy_cost_day_mismatch_total` | Shadow-mode calls whose stored answer differed from the live one, by summary or by refusal code. Zero for a day is the bar for `FM_ENERGY_COST_DAY_READ=on`; each difference also logs a warning with the organization and window |
| `fm_energy_cost_day_lag_seconds` | Now minus `complete_to` of the stored billing-day cost, set by each job run on the leader. Normal is under 35 minutes (one open block, one closing block, the block the store trails by, the close grace); a backfill starts at the horizon and falls by six hours per run. Reads stay correct while it lags, only slower |
| `fm_energy_cost_day_log_rows` | Logged device days waiting for a rebuild at the last run: late writes below the threshold, live price changes, tariff or zone changes. A run rebuilds up to 300 device days, newest first, taken in turn per organization |
| `fm_energy_cost_day_rows_written_total` | Stored billing-day rows the job inserted, replaced or added a block to |
| `fm_energy_cost_day_days_logged_total` | Device days the job itself queued for rebuild: a live price change, a stale tariff or zone, or a new block on a row priced under another identity |
| `fm_energy_cost_day_job_seconds` | Duration of the last job run in seconds |
| `fm_energy_cost_day_job_skipped_total` | Job runs that did not commit because another run committed first. When writers hold the threshold lock past its 250 ms timeout the run still commits, up to the old threshold; a lag that grows by 15 minutes at a time then means a long-running writer transaction |
| `fm_energy_cost_day_job_errors_total` | Job runs that failed; the error is logged by `EnergyCostDayScheduler` |
| `fm_energy_cost_day_org_errors_total` | Organizations a job run could not price (zone lookup, tariffs); their rows are stored live-only and the other organizations still commit. The error is logged by `energy-cost-day` |
| `fm_energy_totals_lag_seconds` | Now minus `complete_to` of the stored hourly, daily and monthly energy totals, set by each job run on the leader. Only closed UTC days are stored, so normal is under 25 hours; a backfill starts at the oldest 15-minute bucket inside `FM_ENERGY_TOTALS_HORIZON_DAYS` and moves one day at a time; history downloaded later below the store joins one older day at a time once that day is rebuilt. Reads stay correct while it lags, only slower |
| `fm_energy_totals_log_rows` | Logged device days waiting for a rebuild at the last run: the device-days of a day the threshold just passed, and late writes below the threshold. A run rebuilds them in batches of `FM_ENERGY_TOTALS_BATCH_DEVICE_DAYS` until only held days remain or its 50 s budget ends. A day of a meter still downloading its history is held until its sync bookmark passes the day end, at most one day, so held days stay counted here during a catch-up |
| `fm_energy_totals_rows_written_total` | Hourly, daily, monthly and hourly-peak rows the job wrote |
| `fm_energy_totals_job_seconds` | Duration of the last job run in seconds |
| `fm_energy_totals_job_errors_total` | Job runs that failed; the error is logged by `EnergyTotalsScheduler` |
| `fm_sensor_totals_lag_seconds` | Now minus `complete_to` of the stored hourly, daily and monthly sensor rows (`device_sensor.numeric_1h`, `numeric_1d`, `numeric_1mo`), set by each job run on the leader. Only closed UTC days are stored, so normal is under 25 hours; a backfill starts at the oldest 15-minute bucket and moves one day at a time. Sensor reads stay exact while it lags, only slower |
| `fm_sensor_totals_job_errors_total` | Job runs that failed; the error is logged by `SensorTotalsScheduler` |
| `fm_em_sync_step_seconds{step,link}` | Histogram of where EM history pull time goes, always on. Steps and links are listed below the table. No device label; per-device detail is in the pass log line |

EM history pull steps. A channel pass starts when its device's sync starts,
less the meter check. The steps are timed back to back from there, so every
step except `queue` adds up to the pass time `pass_s`.

- `meter_check`, one per device sync that asks the meter: the meter
  held-range check (`EMData.GetRecords` paging, each due channel in turn),
  which runs when `device_em.fn_em_meter_check_due` names a channel. It is
  not in any channel's `pass_s` or log line.
- `queue`, one per pass: from the device's due time to its sync starting.
  This is the 1 s scheduler tick, free slots, catch-up brakes and the
  cluster catch-up place. Whole-second resolution.
- `queue_tick`, `queue_held`, `queue_lock`, `queue_place`, one each per
  device dispatch, a dispatch queued again for a full cluster included. They
  split the wait before the pass, and for a pass that runs they add up to its
  `queue`. `queue_tick`: from the due time to the first tick that saw it due
  (the 1 s tick, whole-second due times, and a tick still busy with the last
  one's cursor read). `queue_held`: ticks that saw it due and held it, see
  `fm_em_sync_held_total` for the gate. `queue_lock`: from the tick's pick to
  the device lock, which is the batched cursor, hole and meter-check read for
  every device that tick picked. `queue_place`: getting the cluster catch-up
  place (0 for live passes).
- `prepare`, one per pass: the device's reads before the first page
  (bookmarks, zero-day seed, the next stored record), then the channel's
  own bookmark read when the batched read failed.
- `wait`, one before each page request and one at the pass end: room for the
  page, the pause between pages, the bookkeeping after each write, and the
  rest of the pass after its last page (a yield, giving up on room).
- `device`, one per request, timeouts included: from sending the request to
  its answer. Device, WiFi and network time, plus Fleet parsing the answer
  frame and any event loop delay (`fm_event_loop_window_utilization`).
- `parse`, one per page: checking the answer and building the database rows.
- `write_wait`, one per queued write (a pass's held pages): from queuing in
  the pull admission queue (`fm_internal_values{metric="em_sync_pull_writes_waiting"}`)
  to the start of the database call that takes it.
- `write`, one per database call, failures and retried halves included. One
  em-history connection writes the waiting pages of many meters in one call,
  so `device` count / `write` count is pages per call. The sample's `link` is
  the first page's. In the pass log line, `write_s` is the pass's own time
  in its calls. The same calls are in `fm_db_duration_seconds_total{method="device_em.fn_append_stats_synced_batch_v7"}`
  (or `..._v7_fenced`); Database call phases split them further.

`link` is the transport Fleet uses for the device:

- `ws`: the device's own outbound WebSocket. Fleet cannot tell a LAN from the
  internet or WiFi on it.
- `local`: Fleet's HTTP requests to a LAN device found by mDNS.
- `offline`: the transport closed between the device's online check and its pass.

Finished passes log at most one info line a minute, logger `message-parser`,
for the slowest pass since the last line; `passes` counts every pass it
stands for. The first pass logs at once:
`em-sync pull finished device=<id> shelly=<shellyID> channel=<n> link=<link>
pages=<n> rows=<database rows> from=<start cursor> to=<end cursor> pass_s=
queue_s= prepare_s= wait_s= device_s= parse_s= write_wait_s= write_s= passes=<n>`.
Passes over `FM_EMDATA_PASS_SLOW_MS` add one warning a minute the same way:
`slow em-sync pass device=<id> channel=<n> blocks=<n> total=<ms>ms <stages> passes=<n>`.
A failed pass adds the same sums to its `EM Sync: channel failed` warning.

### Formatted PDF Capacity and Performance

Formatted PDF rendering shares the durable report-worker pool. Ordinary
Latin-script reports use the fast font path; complex-script rows additionally
run the shaped visual and semantic extraction path. The default render budget
is 30 seconds and can be tuned with `FM_REPORT_PDF_RENDER_BUDGET_MS` (minimum
1,000 ms). A budget breach records telemetry and a warning; it does not publish
an incomplete artifact or cancel a render that is still within the report job's
normal lifecycle.

| Metric | Meaning |
| --- | --- |
| `fm_report_worker_capacity_available` | Configured durable worker slots not occupied by report exports |
| `fm_report_worker_saturated` | `1` while report exports occupy every configured durable worker slot |
| `fm_report_pdf_render_budget_seconds` | Effective per-document render budget |
| `fm_report_pdf_renders_active` | PDF renders currently active in this process |
| `fm_report_pdf_last_render_duration_seconds` | Duration of the latest completed or failed render |
| `fm_report_pdf_last_complex_rows` | Complex-script rows in the latest render |
| `fm_report_pdf_render_duration_seconds_total` | Cumulative render time for rate/average calculations |
| `fm_report_pdf_render_samples_total` | Number of completed or failed render observations |
| `fm_report_pdf_render_budget_exceeded_total` | Renders that exceeded the configured budget |
| `fm_report_pdf_render_failures_total` | Renders that failed before publication |
| `fm_report_pdf_complex_documents_total` | Documents that used the complex-script path |
| `fm_report_pdf_complex_rows_total` | Complex-script rows rendered across all documents |

Alert on sustained worker saturation together with queue growth, and on a
non-zero rate of budget breaches or render failures. Use
`fm_report_pdf_render_duration_seconds_total /
fm_report_pdf_render_samples_total` for the process-wide mean. The latest gauge
is diagnostic, not a percentile.

### Audit Log Tab

The Audit Log tab is visible when devMode is enabled or when the observability level is greater than 0 (`obsLevel > 0`). This provides access to the audit trail without requiring full observability to be enabled.

## Debugging Common Issues

### Identifying Bottleneck Modules

1. Enable **Medium** tier
2. Open the **Modules** collapse panel
3. Look for yellow/red cards, these indicate modules under stress
4. Check **RPC Timings** for slow methods (>200ms yellow, >1s red)
5. Check **DB Timings** for slow database queries
6. Check **RPC Errors** panel for recurring method failures and their error messages
7. Use counter rate-of-change indicators to spot rapidly incrementing error counters

### High Event Loop Lag

- EL Lag > 50ms (yellow) or > 100ms (red) indicates the Node.js event loop is blocked
- Check `statusQueue.queueSize`, large queues mean status updates are backing up
- Check `deviceInit.active`, many concurrent device initializations can block the loop

### Memory Issues

- Monitor RSS and Heap in the vitals bar
- Watch the **heap trend arrow**: a persistent red up-arrow indicates a potential memory leak
- If Heap Used approaches Heap Total, garbage collection pressure is high
- Check `events.groupCacheSize`, large group caches consume memory (24h TTL)
- Use **Export Report** to capture a full snapshot for offline analysis

### Device Connectivity Issues

- Check `devices.total` vs expected count
- Compare `devices_connected` vs `devices_disconnected` counters
- Check `device_inits_failed` for initialization errors
- A device that connects but never registers: grep its shellyID in the log for `gather-failed`, and check `device_gather_abandoned_total` by `reason`
- Open the **Init Failures** panel to see the last 50 failures with device IDs and error messages
- Use Device GUI modal diagnostics + RPC timings for per-device debugging

### Capturing a Full Debug Snapshot

1. Click **Export Report** in the toolbar to download a JSON file
2. The report includes backend state, frontend metrics, current logs, and browser info
3. Share this file when reporting bugs or requesting support
4. Pin important log entries before exporting, they will be clearly visible in the pinned section

### Using Keyboard Shortcuts for Fast Triage

- Press `Ctrl+K` / `Cmd+K` to quickly search logs for error patterns
- Press `Ctrl+L` / `Cmd+L` to clear logs when starting a fresh investigation
- Press `Escape` to clear the search and return to the full log view
- Pin relevant error logs as you find them for easy reference

## Adding New Module Stats

To add observability to a new module:

```typescript
import * as Observability from './Observability';

// 1. Register a stat getter (called on /health poll, Tier 1+)
Observability.registerModule('myModule', () => ({
    total: myMap.size,
    active: activeCount,
}));

// 2. Add counters at key code points (Tier 2+)
Observability.incrementCounter('my_module_processed');
Observability.incrementCounter('my_module_errors');
```

No frontend changes needed, the module grid and counters automatically pick up new entries from the backend `/health` response.

### Shared browser report contract

`System.SubmitTelemetry` accepts an optional `browserResources` snapshot on a
live authenticated WebSocket; `null` clears that connection's report. Legacy
interaction-counter submissions remain valid. Medium/Full server monitoring
retains one latest snapshot per connection, with at most 30 feature/state rows.
Repeated cumulative snapshots replace the previous values, rather than adding
them again. Lower tiers clear all reports; closed connections stop appearing.

Tenant administrators use `System.GetBrowserResources` to read their organization's
reports from this backend process. The optional `limit` defaults to 20 and is
bounded at 100; `total` and `truncated` expose omitted reports. SaaS requests without
organization scope are rejected. Unscoped community readers see only unscoped
connections. There is no cross-process or persistent browser history.

`receivedAt` is the server receipt time. Snapshot sample times, UI identity and
measurements are browser claims, not authorization or proof of resource ownership.
A stale/absent report must not be shown as zero consumption. Unsupported browser
capabilities stay explicit. Compare equivalent work and foreground state; these
measurements do not assign server CPU/RAM to individual UIs.
