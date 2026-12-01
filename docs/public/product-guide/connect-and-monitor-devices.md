<!-- audience: public -->
# Connect and monitor devices

This chapter explains how devices join Fleet Manager, how to see whether they
are online, and how to remove them.

## How a device joins

A Shelly device joins by opening a connection to the Fleet Manager server.
This uses the device's Outbound WebSocket setting, pointed at
`wss://<your server>/shelly`. What happens next depends on the device.

With the community edition default settings:

| The device | What happens |
|---|---|
| Connects for the first time | It waits in the **Waiting Room** until someone accepts or rejects it. |
| Was accepted before | It joins directly. |
| Was rejected before | Its connection is closed. |
| Was added from the Devices page by IP address or network scan | Fleet Manager sets up the device's connection and restarts the device. If it connects within 5 minutes, it joins without waiting. |

A server operator can turn on stricter device checks with the server setting
`FM_DEVICE_INGRESS_ENFORCEMENT_MODE` (default `record_only`, which means
off). With stricter checks on:

- a device that connects with an enrollment token goes to the Waiting Room of
  the organization that made the token. Someone still accepts it;
- a device that connects with its own device credential is accepted
  directly, if the credential covers that device.

With the default setting, enrollment tokens and device credentials are not
checked. A device that brings one waits in the Waiting Room like any new
device.

While a device waits, Fleet Manager only reads information from it. It cannot
be controlled, and it is not in the device list.

### Add a device from the web app

Open **Devices**, then **New device**. You can choose:

- **Real device**, a Shelly on your network. You can generate an enrollment
  token (valid for 15 minutes, 1 hour or 24 hours), add a device by IP
  address or host name, or scan the network when network discovery is on.
- **Bluetooth device**, a Shelly BLU sensor. It needs a gateway: an online
  Shelly Pro, Gen3 or Gen4 device with Bluetooth.
- **Custom device**, a device you build from parts of devices you already
  have.

A **Connector** option is also listed, marked as not available yet.

### Accept or reject waiting devices

Open **Devices**, then the **Waiting Room** tab. The tab shows how many
devices are waiting.

- **Accept** adds the device to the fleet. Fleet Manager checks that the
  device's own identity matches the waiting entry. If not, the device is
  refused.
- **Reject** closes the device's connection and remembers the decision. The
  device does not come back to the waiting list on its own. A rejected device
  can be accepted later from the **Denied** list. It joins when it next
  connects. For 5 minutes after a reject (default setting), its connections
  are still refused.
- To act on many devices, choose **Select All**, then **Accept All** or
  **Reject All**. Accepting more than 500 devices at once (default setting)
  runs as a background task with a progress bar and a **Cancel** button.

## See device status

Open **Devices** to see the fleet. Each device card shows its state: a green
dot when online, an **Offline** label when offline, and a moon icon when a
battery device is asleep. Some online battery devices show their battery
level instead of the dot. Custom devices show **Ready**, **Degraded**,
**Offline** or **Preview**.

Battery devices that sleep between reports show as asleep, not offline,
until their wake-up time has passed. If the device reports no wake-up time,
Fleet Manager waits 24 hours.

How Fleet Manager notices a lost device: the server checks each connection
with a regular signal. If the device stops answering, the server closes the
connection and shows the device as offline. With the community edition
settings (a check every 10 seconds, closed after 2 missed answers) this takes
about 20 to 30 seconds. If the server was waiting for an answer from the
device at that moment, it waits one more check, so up to about 40 seconds.
These numbers are worked out from the settings, not measured. A device that
closes its connection shows as offline at once.

Bluetooth sensors are reported by their gateway. If the gateway goes offline,
its sensors show as offline too.

### Find devices

- **Search** by name or ID on the Devices page. Ctrl K (Cmd K on a Mac) puts
  the cursor in that search box. The search button at the top of the page
  searches devices, sites, groups and settings.
- **Filter** by status (online or offline), model, device type, group, tag or
  location. The location filter matches the exact location you pick.
- **Sort** by name (A to Z or Z to A), online first or offline first.
- Click a device to open its panel: name, state, network address and uptime
  (while online), its parts and its settings.

Your filters are remembered in the browser you use.

## Remove a device

On the **Devices** page, choose **Select**, pick the devices, then **Delete**
and confirm.

Deleting a Shelly device removes it from Fleet Manager:

- its record and status are removed;
- its open alerts are closed. Past alerts are kept but no longer linked to it;
- it is removed from every alert rule. A rule left with no devices, groups,
  locations or tags is turned off;
- dashboard items linked to the device are removed.

Deleting does not change the device itself. If the device still points at
the server, it connects again and appears in the Waiting Room. To stop that,
change the device's Outbound WebSocket setting, or reject it when it
reappears.

Deleting a Bluetooth sensor also removes its pairing from the gateway.

## When a device does not appear

- **Check the device's address and certificate setting.** See
  [Run the Fleet Manager server](run-the-server.md#network-and-certificates)
  for the certificate choices and the device settings they need.
- **Check the Waiting Room**, including the **Denied** list.
- **A device that connects too often is paused.** After more than 20
  connection tries in a minute, the device is refused for 5 minutes (default
  settings). After that it can connect again.
- **A very large number of devices at once** is let in at a limited rate.
  Some connections are refused and the device has to connect again.

The web app does not show why a connection was refused. Many refusals are
written to the server logs. See
[Run the Fleet Manager server](run-the-server.md#monitoring-and-troubleshooting).

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-05. Device connection and removal were not run as a tested workflow
for this chapter. Timings are code and community edition defaults, which a
server operator can change. The rules for stricter device checks were read
from the code but not tried.
