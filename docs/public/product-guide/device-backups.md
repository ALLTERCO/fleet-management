<!-- audience: public -->
# Device backups

A device backup is a copy of one Shelly device's settings. Fleet Manager asks
the device to make the backup, downloads it and keeps it. Later you can put
those settings back on the same device, or copy them to another device of the
same model.

A device backup is not a backup of Fleet Manager itself. It does not contain
your locations, users, alert rules, dashboards or energy history. Those live
in the Fleet Manager database and need their own backup. See
[Back up the Fleet Manager server](#back-up-the-fleet-manager-server).

## Why it matters

Devices get reset, replaced or misconfigured. Without a backup, someone has
to set up the device again by hand: its inputs, outputs, schedules, scripts
and webhooks. With a backup, you can restore those settings in one step.

Example (illustrative): an installer replaces a faulty switch in a meeting
room with a new one of the same model. The operator restores the old
device's backup onto the new device. The new device reboots with the old
device's settings.

## What a device backup contains

The device builds the backup file itself, as a set of configuration files.
Fleet Manager stores that file without changing it. The exact content is
defined by the device firmware, not by Fleet Manager.

Fleet Manager treats the device's base configuration as always included. A
backup with no extra parts is listed as **Base config**. When you start a
backup, you can also tick extra parts under **Extra Content**. After the
backup, Fleet Manager records which extra parts the device reports as
included:

| Extra part (label in the web app) | What it covers |
|---|---|
| Schedules | Schedules stored on the device |
| Scripts | Scripts stored on the device |
| Actions | Webhooks set up on the device |
| Virtual & BTHome components | Components added on the device, such as virtual components |
| Persistent counters | Counters the device keeps across restarts |
| BLE pairings | Bluetooth devices paired with this device |
| Matter configuration | The device's Matter data |

A device only includes parts it supports. If the parts the device reports
differ from the parts you asked for, Fleet Manager records that the content
does not match.

Treat backup files as sensitive. They hold the device's settings.

## Make a backup

In the web app, the **Operations** pages are for administrators. Starting a
backup also needs permission to update each device. Only devices that are
online, that you may run actions on, and that report the backup methods are
listed.

1. Open **Operations**, then **Backups**.
2. Select the devices. You can select one device or many. Filters by
   group, location, tag and model help you find them.
3. Choose **Back up**. Tick any extra content, then choose **Start Backup**
   and confirm.

Fleet Manager starts one backup job for the selected devices. For each
device, it:

1. asks the device to create a backup. Fleet Manager expects the device to
   restart to do this;
2. waits until the device reports the new backup;
3. downloads the file in small pieces and stores it.

The job records a result for each device. A device that is offline fails
straight away. Fleet Manager does not wait for it to come back. A device that
does not report its new backup within two minutes also fails. While the
results are on screen, **Retry** starts the failed devices again as a new
job. You can also start a new backup later.

Expect each device to restart once during a backup. Plan backups for a time
when a short restart does not matter.

Fleet Manager does not make device backups on a schedule. Each backup is
started by a person, or by your own software through the API.

### Names

Each backup gets a name. By default it is made from the device name, the
device ID and the date. When the backups finish, you can change the names
and choose **Save & Done**. Later you can use **Rename** on a backup.

If you rename a backup to a name that another stored backup already has, the
other backup is deleted. The same happens when your own software starts a
backup through the API with a name that already exists. Keep names unique if
you want to keep several versions.

## Restore a backup

In the web app you need administrator access. Fleet Manager also checks
that you may update the target device. The target must be online.

1. Open **Operations**, then **Backups**.
2. Pick the backup. Either select devices, choose **Back up**, and pick a
   backup in the **Restore** list (it offers only backups for the models of
   the selected devices). Or switch to the **Backups** view, open a backup
   and choose **Restore**.
3. Tick the target devices. Only online devices of the same model, and the
   same firmware application where both are known, are listed.
4. Choose which content to restore. Only parts that are in the backup can
   be chosen. Then choose **Restore** and confirm.

Fleet Manager checks again that the target is the same model and, where
both are known, runs the same firmware application as the source device. If
not, the restore is refused. It then sends the file to the device in pieces.
The device applies it and restarts.

You can pick several target devices for one backup. Fleet Manager then queues
a separate restore job for each device. This copies the same settings to each
of them. There is no single step that restores each device's own backup
across many devices at once.

If the device is offline or a piece fails during a restore, Fleet Manager
tries each piece up to three times by default, and can start the upload
again from the beginning. After the last piece it waits up to two minutes for
the device to come back. If that does not work, the restore fails. Check the
device afterwards: its settings and behavior are the real result.

## Download and import backup files

Open a backup in the **Backups** view to download its file, for example to
keep a copy outside Fleet Manager. You can also import a backup file with
**Import**. Fleet Manager checks that the file is a Shelly backup for a known
model and reads the model from the file itself. Importing needs permission
to update devices.

## Where backups are stored

Fleet Manager keeps backup files on the Fleet Manager server, not in its
database. On a community edition server, the files are in the Fleet Manager
data volume and the list of backups is in its configuration volume.

## Back up the Fleet Manager server

On a community edition server, the person who runs the server backs it up.
The `deploy-public.sh` tool has these commands:

| Command | What it saves |
|---|---|
| `backup-db create` | The Fleet Manager database, and Node-RED data when Node-RED is on |
| `backup-state` | Server secrets, keys and certificates (an encrypted file) |
| `backup-nodered` | Node-RED flows and settings |

None of these commands copies the stored device backup files. To keep device
backups safe as well, back up the Fleet Manager data and configuration
volumes with your own server backup, or download important device backups.
See [Run the server](run-the-server.md#back-up-the-server), the
[`deploy-public.sh` reference](../reference/deploy-public-reference.md) and
the [rollback procedure](../../reference/rollback.md).

## Limits

- Restore works only between devices of the same model and firmware
  application.
- The device must be online for both backup and restore.
- The device restarts during backup and during restore.
- A backup is a copy of settings at one moment. Later changes on the device
  are not in it.
- Developers can find the exact methods in the
  [device backup reference](../../reference/backups.md).

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-06. The backup calls on the device are not described in the public
Shelly API documentation we checked, so the device-side content and the
restart come from Fleet Manager's handling of the file. The steps were not
run as a tested workflow on a real device for this chapter.
