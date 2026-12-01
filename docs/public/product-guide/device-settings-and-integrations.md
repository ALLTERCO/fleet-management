<!-- audience: public -->
# Device settings and other systems

Fleet Manager can show and change many settings on a Shelly device: its
networks, its schedules and scripts, and its links to other systems such as
KNX, Matter, Modbus or MQTT. This chapter explains who does what. The short
version: **Fleet Manager changes the device's settings. The device runs the
protocol. The other system is a separate product.**

## Three parts, three jobs

| Part | Its job |
|---|---|
| Fleet Manager | Reads the device's settings, shows them, and sends changes to the device. Checks that the person may change that device. |
| The Shelly device | Stores the settings and runs the function: joins the KNX installation, serves Modbus, connects to an MQTT broker, runs its scripts. |
| The other system | Its own controller, broker or installation, such as a KNX installation, a Matter controller, a Modbus client or an MQTT broker. It is set up with its own tools. |

So when a device page in Fleet Manager shows a KNX section, it means: this
device has a KNX function, and Fleet Manager can change its KNX settings.
It does not mean Fleet Manager is a KNX controller.

## Settings depend on the device

Open a device, then choose **Settings**. The sections are grouped as Device,
Networks, Bluetooth, Automation, Hardware, Integrations, System and
Maintenance.

Most sections appear only when the device lists the matching methods in its
own method list. The device reports that list itself. A few sections depend
on other device data, and **Diagnostics** is always there. So two devices
can show different sections, and the same model can show different sections
after a firmware update.

The sections Fleet Manager knows include:

| Group | Sections |
|---|---|
| Device | Details; on some devices also energy settings, or parts and relationships |
| Networks | Wi-Fi 1, Wi-Fi 2, access point, range extender, Ethernet, Outbound WebSocket, RPC over UDP, Cloud, MQTT, Local Network Messaging, Zigbee |
| Bluetooth | Bluetooth settings, assigned Bluetooth devices |
| Automation | Scripts, schedules, webhooks, virtual components |
| Hardware | LED strip, add-on peripherals, device LED |
| Integrations | Matter, Modbus, serial port, Modbus RTU tools, KNX |
| System | System, Diagnostics |
| Maintenance | Firmware, device password (physical devices only) |

To change a setting, you need permission to update that device. The device
must be online. If the device rejects a change, Fleet Manager shows the
device's error.

## Example: KNX

KNX is a standard for building control, used for lighting, blinds and
heating. Some Shelly devices can join a KNX installation themselves.

**What the device does.** According to the Shelly documentation, KNX is
available on Gen3 and Gen2 Pro devices, as a preview feature since firmware
1.4.0-beta1. The device connects to the KNX installation over the network
using KNXnet/IP routing. This needs a KNX IP router on the same network as
the device. KNXnet/IP tunneling is not supported. The device's switch,
light, cover and input functions can then be linked to KNX group addresses.

**What Fleet Manager does.** On a device that reports a KNX function, the
KNX section in the device settings lets you:

- turn KNX on or off on the device;
- set the device's KNX individual address;
- set the KNX routing multicast address.

Turning KNX on, or changing the routing address, needs a device restart.
The individual address must be unique in the KNX installation. Fleet Manager
sends these settings to the device and shows the device's answer. When the
device says a restart is needed, the section offers to restart it.

The device's per-function KNX links (group addresses for each switch, light,
cover or input) can be read and changed through the Fleet Manager API. The
web app does not have a screen for them.

**What Fleet Manager does not do.** Fleet Manager does not connect to the
KNX installation. It does not send or receive KNX messages, does not program
other KNX devices, and does not replace KNX tools such as ETS. The link
between the Shelly device and the KNX installation works without Fleet
Manager, once the device is set up.

**What else you need.** A working KNX installation, a KNX IP router on the
device's network, a unique individual address for each Shelly device, and
someone who plans the group addresses with your KNX tools.

**How to check it.** In Fleet Manager, open the device's KNX section and
confirm the settings the device reports. Then test the function from the
KNX side, for example by switching the light from a KNX push button. That
second test is outside Fleet Manager.

## Other protocols follow the same rule

| Function | What Fleet Manager does | What stays outside Fleet Manager |
|---|---|---|
| Matter | Shows and changes the device's Matter settings and pairing information | The Matter controller and its app |
| Zigbee | Shows and changes the device's Zigbee settings and network state | The rest of the Zigbee network |
| Modbus | Shows and changes the device's Modbus settings | The Modbus client or server on the other side |
| Modbus RTU tools | Reads and writes registers and coils through the device, to inspect and test | The connected Modbus RTU equipment |
| Serial port | Shows and changes the device's serial port settings | The equipment on the serial line |
| MQTT | Shows and changes the device's MQTT broker settings | The MQTT broker and its clients |
| DALI | Shows the device's DALI bus state and groups, and can ask the device to scan or ping its DALI equipment | The DALI lighting equipment and its setup |

In each case the device does the protocol work. Fleet Manager is a way to
manage the device's settings for it, across many devices.

## Change many devices at once

| Task | Where | Result per device | Offline devices |
|---|---|---|---|
| Push the same settings | **Settings**, then **Configurations** | Success or failed, with a retry for failed devices | Fail; not applied later |
| Send the same command | **Automations**, then **Actions** | Shown per device | Fail; not applied later |
| Push a certificate | **Settings**, then **Security**, then **Certificates** | Status and last error per device | Fail |
| Set or rotate device passwords | **Settings**, then **Security**, then **Credentials** | Status per device | Fail |
| Firmware and backups | **Operations** | Per device | See [Firmware updates](firmware-updates.md) and [Device backups](device-backups.md) |

**Configuration profiles.** A profile holds settings sections such as Wi-Fi,
Outbound WebSocket, MQTT, Bluetooth, system, switch, cover, input and light.
A profile is linked to devices through groups: in a group's settings, pick
the profile. Then **Deploy** in Configurations sends the profile to every
device in those groups, six devices at a time by default.

Know these limits before you rely on it:

- the deployment runs in your browser tab. Closing the tab stops it, and it
  is not listed on the Jobs page;
- a device that fails one section stops there, and the result shows only
  "Failed", without the reason;
- adding a device to a group later does not apply the profile by itself, and
  Fleet Manager does not check later whether devices still match the profile.

**Device passwords.** **Rotate selected** gives each chosen device a new
strong password. The list of new passwords is shown once, so download it
when it appears. Fleet Manager keeps the passwords. Later, an administrator
can reveal one device's password again; the reason they give is written to
the audit log.

## What Fleet Manager integrates with directly

Some connections are made by Fleet Manager itself, not by the device:

- **Notifications.** Fleet Manager sends alert messages through channels
  such as email, Microsoft Teams and Telegram. See the setup guides for
  [email](../guides/smtp-setup.md), [Teams](../guides/teams-setup.md) and
  [Telegram](../guides/telegram-setup.md).
- **Node-RED.** An optional add-on for automation flows, reached from
  **Automations**. The community edition does not include or start Grafana.
  See [Automations and integrations](automations-and-integrations.md).
- **Your software.** The [API](../../api/guides/00-introduction.md) and AI
  tools through [MCP](../../reference/ai-and-mcp.md) act with a user's
  permissions.

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-06, and the KNX part against the Shelly API documentation for KNX.
No KNX installation, Matter controller or Modbus equipment was used to test
it.
