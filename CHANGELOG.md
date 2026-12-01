<!-- audience: public -->
# Changelog

Upgrade steps are in the release notes of each version.

## [1.93.0] 2026-12-01

### Added

- Organizations: Add owner data export and automatic closure; closure needs
  a separate deletion journal
- Organizations: Save the country and review regional changes
- Energy: Store hourly, daily and monthly energy and sensor totals
- Billing: Take bill energy totals from the meter counter
- Devices: Add a component profile editor and check native profile commands
- Cameras: Add native settings, stream checks and play sound
- Dashboards: Refuse a dashboard save made from an old copy
- MCP: Need a person for critical writes, and add a routine mode
- Monitoring: Show page load times, browser resources and memory per
  WebSocket connection
- Logs: Show server logs to the administrator of a self-hosted install
- AI tools: Serve one public `llms.txt` on every server

### Changed

- Server: Reorganize the server code into 17 business areas on a shared
  platform layer, each with one public entry point; behavior stays the same
- Server: Start on the NestJS framework; the entry file is now `dist/main.js`
  (was `dist/app.js`) **BREAKING CHANGE** for hand-made container setups
- Access: Rights come only from Fleet assignments; Zitadel project roles no
  longer give rights **BREAKING CHANGE**
- API: Remove `permission.GetRoles`, `GrantRoles` and `RevokeRoles`
  **BREAKING CHANGE**
- API: `user.SimulateV2` no longer accepts `builtInRoles` **BREAKING CHANGE**
- Devices: A new device on an organization-wide token waits for approval;
  at most 1000 new devices per token per hour **BREAKING CHANGE**
- Node-RED: Flows can no longer call `http.*` or `notification.*` methods
  **BREAKING CHANGE**
- Node-RED: Runs on its own Docker network; flows can no longer reach the
  database, Redis or Zitadel by name **BREAKING CHANGE**
- Sign-in: MFA is on by default (`ZITADEL_FORCE_MFA=true`)
  **BREAKING CHANGE**
- Installer: `upgrade` checks the image signature when `COSIGN_PUBLIC_KEY`
  is set; without it, it warns and uses the version tag
- Status: Status timeline and history no longer return sensor fields; use
  `sensor.Query` **BREAKING CHANGE**
- Sensors: The smallest sensor bucket is 15 minutes **BREAKING CHANGE**
- Tariffs: New tariff windows start and end on 15-minute steps
- Installer: Rollback restores the image with its own settings and the
  matching database backup
- Installer: Refuse rollback to v1.92.0
- Database: Migrations wait less for locks and keep data and table changes
  apart
- Performance: Faster meter history sync, energy reports, cost reads and
  first page load
- Monitoring: `/metrics` accepts the server-health right; server health is
  for operators only
- Bundled versions: Zitadel v4.20.0, TimescaleDB 2.31.0, Traefik v3.7.17,
  Redis 7.4.12, Node-RED 5.0.10, Dozzle v11.4.0, Node.js 24.22.2

### Fixed

- Devices: Reconnect devices added with a one-time link after a restart or
  firmware update
- Devices: Show Bluetooth TRV controls in its panel
- Devices: Keep a sleeping device's last state when it reconnects
- Maps: Load map tiles and keep the map tooltip and energy totals in step
- Reports: Use the report day's time zone and count coverage from the first
  whole 15-minute block
- Dashboards: Give map dashboards their full height, keep data table groups
  and sort, and keep reflowed layouts
- Energy: Report open meter gaps in every energy read
- Notifications: Create contact point delivery jobs and keep routing rules in
  the caller's scope
- Status: Keep saving device status while Redis is down
- Firmware: Stop rewriting firmware settings at startup
- Jobs: Save the real reason a firmware or backup job failed
- Installer: Keep the saved sign-in address on upgrade

### Removed

- Settings: Remove `FM_UI_REPLAY_TRAIL_LENGTH_SEC`,
  `FM_EMSYNC_PULL_PAGES_PER_CONNECTION` and `FM_BLU_TELEMETRY_FAILOVER_MS`;
  they are ignored if set

### Security

- Access: Keep moves, lists, events, variables, server logs and backups inside
  their organization
- Access: A deny always wins, also over admin shortcuts
- Sign-in: End old support and service sessions, and audit support access
- Devices: Need TLS before older devices are admitted, and encrypt stored
  device credential digests
- Web: Send CSP and origin checks on every browser response
- Notifications: Check every webhook address and drop secrets when a channel
  changes
- Backups: Need update rights to download or restore backups
- Audit: Redact secrets and record firmware uploads
- Installer: Keep secrets off the command line
- Node-RED: Update the bundled image to 5.0.10 to fix a critical OpenSSH
  flaw (CVE-2026-123158)

## [1.92.0] 2026-10-08

### Added

- MCP: Add access levels, scoped keys, browser sign-in, approvals and audit
  for AI tools, and a Connect your AI page
- Node-RED: Add the Node-RED add-on (`up --nodered`) with Fleet Manager nodes,
  webhooks, backup and restore
- Billing: Add the bill page, utility quotes, stepped and block tariffs, taxes,
  gas units and export credit
- Reports: Add carbon totals, PDF files, streamed interval reports and
  multi-location reports
- Energy: Add consumption anomaly reads and an overnight baseline
- Energy: Add power-quality values and charts for every measured metric
- Alerts: Add one New alert menu, per-channel notification layouts and notify
  once
- Alerts: Show who resolved or silenced an alert
- Alerts: Add device key expiry warnings and a system alert banner
- Devices: Add a control panel for virtual components and battery module
  actions
- Devices: Add a device detail view with charts, debug and JSON tabs
- Devices: Add paced device key rotation and a list of expiring keys
- Devices: Add import of Shelly device backups and bulk firmware update checks
- Dashboards: Add new widgets and redesigned device, meter and group cards
- UI: Add app-wide search in the header, and language and region settings
- Access: Add roles limited to a location, and scoped tokens
- API: Add `User.GetMe`, and declared return types for more than 100 methods
- Metrics: Add database, Redis, HTTP, queue and capacity metrics on `/metrics`
- Installer: Add `upgrade --local`, `rollback --backup` and
  `rollback --image-only`
- Installer: Add `up --env dev` to run Fleet Manager from source
- Installer: Check `FM_SECRET_KDF_SALT` before every start and refuse when the
  saved and running values differ

### Changed

- MCP: `/mcp` no longer accepts browser sessions; use a scoped key or an OAuth
  token **BREAKING CHANGE**
- Database: `FM_DB_CONNECTIONS` replaces `FM_DB_POOL_MAX` and
  `FM_OUTBOX_CONCURRENCY` **BREAKING CHANGE**
- Energy: Keep raw energy readings 7 days (was 31); long-term history stays in
  the 15-minute rollup **BREAKING CHANGE**
- Installer: `upgrade` backs up, checks health and rolls back on failure
- Installer: New installs get random admin passwords
- Performance: Rework alerts, energy rollups and device snapshots for large
  fleets
- UI: Compress large live update messages to use less bandwidth
- UI: Use one chart library for all charts
- Bluetooth: Count devices as online through their gateway
- Access: Users with a limited role see only the devices and places in their
  scope
- Organizations: Default the time zone to UTC
- Devices: Use one wizard for all add-device flows
- Bundled versions: Zitadel v4.19.4, TimescaleDB 2.30.2, Traefik v3.7.13,
  Redis 7.4.11, Node-RED 5.0.7

### Fixed

- Energy: Fix missing water, gas and heat meters in energy reports
- Energy: Fix totals, rollups and live rows during a database outage
- Billing: Fix billing dates and partial coverage prices
- Waiting room: Fix approval, rejection and discovery
- Devices: Fix deleted devices coming back
- Bluetooth: Fix scan, pairing names and renames
- Notifications: Fix SMTP, Teams and test sends
- Alerts: Fix hold timers, quiet hours and repeat notifications
- Virtual components: Fix settings and sensor readings
- Users and locations: Fix user, service user and location edits
- Installer: Fix `upgrade` rolling itself back on the default HTTPS install
- Installer: Fix rollback after a failed upgrade with `FM_VERSION=latest`
- Installer: Fix a second `up` on a running install
- Installer: Fix `rollback` after `upgrade --migrate-first`
- Installer: Fix `migrate` losing Zitadel HTTPS settings

### Removed

- Energy: Remove environment data from the energy report and dashboard
- Installer: Remove the fixed default admin password

### Security

- Authentication: Users stopped in Zitadel can no longer use old credentials
- Audit: Audit log reads need manage rights or the auditor role
- Access: Scoped tokens and grants stay within their scope
- MCP: Redact secrets in AI results and logs
- Devices: Never store device keys in setup records
- Backups: Validate and size-cap backup imports
- Installer: Setup output no longer shows admin passwords
- Dependencies: Update `proxy-addr`, `js-yaml`, `fast-uri`, `undici`, `jspdf`
  and `maplibre-gl`

[1.93.0]: https://github.com/ALLTERCO/fleet-management/compare/v1.92.0...v1.93.0
[1.92.0]: https://github.com/ALLTERCO/fleet-management/compare/v1.91.0...v1.92.0
