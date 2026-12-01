<!-- audience: public -->
# Run the Fleet Manager server

This chapter is for the person who runs a community edition server. It
explains what the server needs, how to update it, what to back up, and where
to look when something goes wrong. A hosted service is run by its provider.

The exact commands and flags are in the
[`deploy-public.sh` reference](../reference/deploy-public-reference.md) and the
[deployment guide](../../../deploy/public/deployment.md).

## What the server needs

- **A machine.** Ubuntu or Debian, Raspberry Pi OS (64-bit), Arch Linux or
  macOS, on a 64-bit Intel/AMD or ARM processor, with Docker.
  `deploy-public.sh up` installs missing tools. The reference gives sizing
  guidance. This review found no test results behind those numbers.
- **Internet access for images.** The first start and every upgrade download
  images from Docker Hub and the GitHub container registry.
- **Open ports.** 443 and 80. `deploy-public.sh up` always turns HTTPS on.
  Port 80 carries plain `ws://` for Shelly Wall Display devices and sends
  other traffic on to HTTPS.

What runs on the server: Fleet Manager, its database (TimescaleDB), a cache
(Redis), the HTTPS proxy (Traefik), and the sign-in service (Zitadel) with
its own database and a daily backup job. Optional: a log viewer, mDNS device
discovery and Node-RED.

### Network and certificates

`deploy-public.sh up` uses HTTPS with a self-signed certificate unless you
choose otherwise. Other options are a Let's Encrypt certificate for a public
domain name (port 443 must be reachable from the internet), or your own
certificate.

Devices connect to `wss://<server>/shelly`. With a self-signed certificate,
set the device's TLS mode to **User TLS** and upload the server's CA
certificate to the device. Shelly Wall Display devices accept only certain
certificates, the deployment guide says. They connect over plain
`ws://<server>/shelly` on port 80, which is on by default for that reason.
See the
[deployment guide](../../../deploy/public/deployment.md#connecting-devices).

## Update the server

Run `deploy-public.sh upgrade` (`update` does the same). It:

1. checks the encryption salt for stored secrets, and stops if it is
   missing or does not match the running server;
2. refuses to continue if a database or sign-in migration needs a separate
   step, and tells you which command to run;
3. updates the cache access rules, the Node-RED permissions and the sign-in
   setup for AI clients;
4. saves a copy of the current Fleet Manager image, for the `rollback`
   command;
5. checks disk space and makes a database backup, and stops if the backup
   fails;
6. downloads and starts the new Fleet Manager version (and Node-RED, if on);
7. waits for the server to report healthy (up to 180 seconds by default),
   checks that `/health` answers, and compares the database migration state
   before and after;
8. keeps the newest 5 database backups and deletes older ones, including
   backups you made by hand;
9. updates the HTTPS routes, the sign-in page service and the database
   extension. If one of these fails, the upgrade reports an error, but
   Fleet Manager stays on the new version.

If step 6 or 7 fails, the script goes back automatically. It restores the
database backup and starts Fleet Manager with the image tag that ran before.

What an automatic rollback does not undo:

- data written between the backup and the failure is lost;
- only Fleet Manager and its database go back; Node-RED, the cache and the
  sign-in service do not;
- the changes from step 3, and new values written to the state folder, stay.

The automatic rollback goes back by image tag. The default tag is `latest`.
After the download, `latest` names the new version, so this review could not
confirm that the app really goes back. After a failed upgrade, check the
version at `/version`.

`--no-backup` skips the backup, so a failed upgrade cannot restore the
database. `--unsafe` skips the migration check, the backup, the basic check
and the rollback, downloads all images and runs `up`. Avoid both on a server
with real data.

To go back by hand, `deploy-public.sh rollback` starts the Fleet Manager
image saved in step 4. First it restores the database backup recorded by the
last successful upgrade. `--backup <file>` picks another backup.
`--image-only` keeps the current database. Only the most recent upgrade can
be rolled back this way. Node-RED is not rolled back.

Check the release notes for your version before upgrading. Each release on
GitHub carries them. A large upgrade may tell you to run
`upgrade --migrate-first --yes`.

## Back up the server

| What | Command | Where it goes |
|---|---|---|
| Fleet Manager database | `backup-db create` (also saves Node-RED when it is on) | `deploy/state/backups/`; each upgrade keeps only the newest 5 |
| Server secrets, keys and certificates | `backup-state --passphrase` | an encrypted file, in `./backups` under the folder you run it from |
| Node-RED flows | `backup-nodered` | `deploy/state/backups/nodered/`, newest 5 kept |
| Sign-in database | automatic, daily | `deploy/state/backups/zitadel/`, kept 7 days |

Not covered by any of these commands: the Fleet Manager data, configuration,
uploads and plugin volumes. Those hold stored device backup files, uploaded
firmware files and similar. Back them up with your own server backup. See
[Device backups](device-backups.md#back-up-the-fleet-manager-server).

All backups above sit on the same machine. Copy them somewhere else.

**Keep the server state safe.** The `deploy/state/` folder holds passwords,
keys and the encryption salt for stored secrets. Never change or delete the
encryption salt once the server has data: stored secrets could no longer be
read. The scripts refuse to start, update, roll back or restore when the
salt is missing or differs from the running server's. `deploy-public.sh down
--volumes` deletes all data and the whole `deploy/state/` folder, with the
backups in it. In a terminal it asks you to type `yes` first, unless you
pass `--yes`.

## Monitoring and troubleshooting

- **In the web app:** **Settings**, then **Monitoring**, for administrators.
  It shows an overview, activity (live view, ingest, commands, connections,
  events), logs and the audit log, system information (runtime, host,
  database, services) and tools. The **Troubleshoot** tool shows the messages
  of devices you choose. The audit log and Troubleshoot need audit log
  access.
- **From the command line:** `deploy-public.sh status`, `logs`, `doctor` and
  `ip`. `doctor` checks Docker, tools, images, ports, the state folder,
  certificates, network, disk and running services.
- **Health addresses:** `/health` returns whether the server is online and
  its version. `/version` returns build details.
- **Log viewer:** `up --logging` starts a log viewer that listens only on the
  server itself (port 9999). It needs a users file, set in
  `DOZZLE_USERS_FILE`. Reach it through an SSH tunnel.

## Versions and changes

The running version is shown under **Settings**, then **Monitoring**, on the
**Runtime** page, and at `/version`. Release notes come with each release on
GitHub.

## Support and security

- Bugs and feature requests: [GitHub Issues](https://github.com/ALLTERCO/fleet-management/issues),
  as named in the community edition README. Run `deploy-public.sh doctor`
  first and include its output.
- Security problems: report privately as described in the security policy
  (`SECURITY.md`), not in a public issue.

This review found no published support commitment or response time for the
community edition.

## What was checked

Every statement in this chapter was checked against the deployment scripts
and source code on 2026-10-05. No install, upgrade, backup or rollback was
run for this chapter. Whether the GitHub issue tracker is open was not
checked.
