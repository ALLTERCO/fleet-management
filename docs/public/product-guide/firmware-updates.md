<!-- audience: public -->
# Firmware updates

Firmware is the software that runs on the Shelly device itself. Fleet Manager
can update it on one device or on many at once, and it records what happened
on each device.

## Why it matters

Firmware updates bring fixes and new device functions. Without a central
tool, someone has to open every device and update it, then check each one.
Fleet Manager starts the updates for a selection of devices, then checks
each device and keeps a result per device.

Example (illustrative): an operator updates all light switches in one
building to the latest stable firmware. The job finishes with most devices
updated and two failed, because they were offline. The operator updates
those two later.

## Where the firmware comes from

You can update a device in three ways:

- **Stable or beta channel.** Fleet Manager asks the device to install the
  latest stable or beta firmware. The device downloads the update itself.
  The device reports which stable or beta update it can get; Fleet Manager
  does not decide that.
- **A file from the firmware library.** A platform administrator uploads a
  firmware file to Fleet Manager first. The device then downloads it from
  the Fleet Manager server. Fleet Manager refuses a file whose version is
  not newer than the device's current firmware (the same version counts as
  not newer). The API has an option to allow this; the web app does not
  offer it. Fleet Manager does not block a library file that names another
  model; it only logs a warning. Check the file before you use it.
- **A download address (URL).** The device downloads the file from that
  address itself. Fleet Manager cannot inspect that file, so it does not
  check its version.

## Update devices

In the web app, the **Operations** pages are for administrators. Starting an
update also needs permission to run actions on each device. Only online
devices that report the update method can be selected.

1. Open **Operations**, then **Firmware**.
2. Select the devices. You can select one or many. Filters by group,
   location, tag, model and status help you find them.
3. Choose **Next**. Then choose **Stable**, **Beta**, a file from the
   **Library**, or a **URL** under **Custom Firmware**.
4. Start the update.

Fleet Manager creates one firmware job for the selection. It works through
the devices a few at a time (three by default). For each device it:

1. checks that the device is online. If not, that device fails straight away;
2. for a library file, checks the version as described above;
3. tells the device to update;
4. shows the device's download progress while the device reports it;
5. waits for the device to come back and asks it for its firmware version.

## What proves an update succeeded

A device counts as **done** when, after the update, it reports a different
firmware version or build than before. When the target build is known,
Fleet Manager can also accept the device reporting that build. Fleet Manager
stores the version the device reported.

So "done" means the device now reports new firmware. For a channel update, it
does not mean Fleet Manager compared the result with a specific version
number. Check the reported version if you need a specific one.

A device counts as **failed** when:

- it was offline when its turn came;
- it refused the update command, or reported an update error;
- it still reported its old firmware after the waiting time (two minutes by
  default).

When the device still reports its old firmware after the waiting time,
Fleet Manager asks it to roll back to its previous firmware. Not every
firmware supports this, so the request may have no effect. Check the device.

The whole job is marked **failed** if any device failed, and **done** only
if every device succeeded. A started job does not mean the devices were
updated. Look at each device's result.

## Check the results

The **Firmware** page shows each device's status in a progress strip while
the update runs and after it ends, with a retry for failed devices.

**Operations**, then **Jobs**, lists running and recent jobs. While a job
runs, it shows how many devices are done and how many failed, and a link to
the Firmware page. The Jobs page has no view of each device's result.

## Offline devices and retries

Fleet Manager does not wait for an offline device and does not retry a failed
device on its own. To try again, retry the failed devices from the Firmware
page, or start a new update later. A retry is a new job.

The API can cancel a job (`Job.Cancel`). Cancel stops devices that have not
been told to update yet. A device that already received the update command
keeps going. The Jobs page has no cancel button for firmware jobs.

`Job.Resume` in the API starts the stopped devices of a cancelled job again.
It refuses when any device in the job is marked as unknown.

When the Fleet Manager server starts again after a restart, it looks at
devices whose update had been in progress for more than five minutes (by
default):

- a device that had not been told to update yet is marked as stopped;
- a device that had already been told to update is marked as unknown.
  Fleet Manager cannot tell whether it finished. Check those devices.

Such a job is finished, and can be resumed, only if another device in the
same job is processed after the restart. Otherwise the job stays as running
and `Job.Resume` refuses it. Start a new update for those devices.

## Automatic updates

On the Firmware page you can set automatic updates for the selected devices
to stable, beta or off. Fleet Manager then checks those devices once a week,
on Sunday at 03:00 UTC, and creates firmware jobs for devices with an
update. Offline devices are skipped in that run. The results appear like any
other job.

## Limits

- Devices must be online when their turn comes.
- Each device restarts to apply new firmware.
- Two updates cannot run on the same device at the same time.
- The firmware itself, and what it changes, come from Shelly.
- Developers can find the exact methods in the
  [API reference](../../generated/api.md).

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-06. The steps were not run as a tested workflow on a real device for
this chapter. The update command follows the Shelly API documentation for
`Shelly.Update`, which takes either a stable or beta stage or a URL. That
documentation does not describe the restart or the roll back.
