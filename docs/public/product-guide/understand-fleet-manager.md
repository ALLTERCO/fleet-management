<!-- audience: public -->
# Understand Fleet Manager

Fleet Manager is software for looking after many Shelly devices in one place.
It shows where each device is, whether it is online and what it reports. It
lets you change settings, update firmware and save backups on one device or
on many. It can watch readings, raise alerts and report energy use.

Fleet Manager runs on a server. You can run that server yourself with the
community edition, or use a service that someone else runs for you. The
devices stay where they are: in your buildings, on your network.

## The problem it solves

A few Shelly devices are easy to manage one at a time, through each device's
own web page or app. That stops working when you have hundreds of devices across
several buildings. Then people need to answer questions like these:

- Which devices do we have, where are they, and which ones are offline?
- Which devices still run old firmware, and did the last update work?
- If a device fails or is replaced, can we put its settings back?
- Who may change what, and in which buildings?
- How much energy did this building use last month?

Fleet Manager gives one place to answer them, and one place to act.

## Who is involved

A typical setup involves these roles. In a small company, one person may do
several of them.

| Role | What they do with Fleet Manager |
|---|---|
| Installer | Mounts and wires devices, and points each device at the Fleet Manager server. |
| Administrator | Accepts new devices, sets up locations, users and permissions. |
| Operator | Watches status and alerts, and runs everyday tasks such as updates and backups. |
| Server operator | Installs, updates and backs up the Fleet Manager server itself (community edition). |
| Developer | Connects other software through the API, if needed. |

Fleet Manager has built-in permission sets with similar names, for example
`installer`, `operator` and `viewer`. An administrator can also limit a person
to some locations, groups, tags or devices. See [Users and permissions](#users-and-permissions).

## How it fits together

![Diagram: people reach the Fleet Manager server over HTTPS. Shelly devices connect out to the server over a WebSocket. The server keeps its own database and signs people in through Zitadel. It can send notifications and work with the Node-RED add-on and your own software. Building systems such as KNX connect to the device directly.](images/system-overview.svg)

There are three kinds of parts. Each does its own job.

**Fleet Manager** is the server and its web app. It keeps the list of devices
and their history, and it sends commands to devices. It stores its data in its
own database (TimescaleDB, a PostgreSQL database). People sign in through
Zitadel, a sign-in service that runs next to Fleet Manager.

**Each Shelly device** runs its own firmware. The device does the real work:
it switches loads, measures energy, reads sensors and runs its own schedules
and scripts. Fleet Manager reads from the device and asks the device to make
changes. It does not replace the device's firmware logic.

**Other systems** are separate products. Some are used by Fleet Manager, such as
an email server or a Teams channel for alert messages. Some are used by the
device, such as a KNX installation or a Matter controller. Fleet Manager can
change those settings on a device that supports them. It is not part of the
link between the device and that system. See
[Device settings and other systems](device-settings-and-integrations.md).

### How devices connect

Each device opens its own connection to the Fleet Manager server. This uses a
device feature called Outbound WebSocket. The installer turns it on in the
device's settings and enters the server address, for example
`wss://fleet.example.com/shelly`. The exact steps are in the
[deployment guide](../../../deploy/public/deployment.md#connecting-devices).

Because the device dials out, the server does not need to reach into the
device's network. The device needs to reach the server. Fleet Manager sends
its commands back over the same connection.

A device that connects for the first time is not trusted yet. It waits in the
**Waiting Room**. While it waits, Fleet Manager only reads information from
it. Someone with permission, such as an administrator or an installer,
accepts it or rejects it. The Devices menu shows how many devices are
waiting. An accepted device joins the fleet, and joins directly when it
reconnects later. A rejected device stays rejected until someone accepts it.

With the default server settings, every new device waits, with one
exception: a device added from the Devices page by IP address or network
scan. Fleet Manager sets up that device's connection, and if the device
connects within 5 minutes, it joins without waiting. Enrollment tokens and
device credentials are checked only when the server operator turns on
stricter device checks. See
[Connect and monitor devices](connect-and-monitor-devices.md#how-a-device-joins).

Shelly BLU sensors do not connect on their own. A gateway device with
Bluetooth reports them.

### When something is offline

If a device is offline, Fleet Manager shows it as offline and cannot send it
commands. The Firmware and Backups pages offer only online devices. If a
device is offline when its turn comes in a firmware or backup job, that
device fails. The job does not wait for it to come back. The firmware and
backup chapters explain what you see in that case.

If the Fleet Manager server is down, devices keep running on their own
firmware. Settings and schedules that live on the device keep working. Fleet
Manager cannot send commands or collect readings until it is back. Each
device then connects again on its own.

## An example premises

This example is made up to show how the parts work together. It is not a
customer story.

A company has two office buildings and a small warehouse. Each building has
Shelly devices for lights, sockets, energy meters and temperature sensors.

**Setting up.** The installer mounts the devices and sets each one to connect
to the company's Fleet Manager server. The devices appear in the Waiting Room.
The administrator checks the list and accepts them.

**Organizing.** The administrator creates a location for each building, with
floors and rooms inside. Each device is assigned to the room it is in. A group
"Meeting room lights" collects the light switches in all meeting rooms, across
both buildings. A tag `leased` marks devices the company rents. See
[Organize equipment across premises](organize-equipment.md).

**Everyday work.** The facility team opens a dashboard for each building.
They sort the device list to show offline devices first. An alert rule
covers one building and sends an email when a temperature sensor reads too
high. An energy dashboard shows the energy use of the whole fleet, and
another one shows one group of meters.

**Maintenance.** Before a firmware update, the operator saves a backup of the
meeting room devices. The operator then starts one firmware update for the
group's devices. The job records a result for each device. Two devices went
offline before their turn, so their updates failed. The operator updates
them later, when they are back online. See [Device backups](device-backups.md) and
[Firmware updates](firmware-updates.md).

## What you can do with Fleet Manager

This map groups the main tasks. Each one has a chapter in this guide.

| Task | Where it is explained |
|---|---|
| Connect devices, accept them, see their status | [Connect and monitor devices](connect-and-monitor-devices.md) (this guide) |
| Organize devices by place, group and label | [Organize equipment](organize-equipment.md) (this guide) |
| Save and restore device settings | [Device backups](device-backups.md) (this guide) |
| Update firmware | [Firmware updates](firmware-updates.md) (this guide) |
| Change device settings, protocols and integrations, and many devices at once | [Device settings and other systems](device-settings-and-integrations.md) (this guide) |
| Dashboards, energy and reports | [Dashboards, energy and reports](dashboards-energy-and-reports.md) (this guide) |
| Alerts and notifications | [Alerts and notifications](alerts-and-notifications.md) (this guide) |
| Automations, Node-RED, the API and AI tools | [Automations and integrations](automations-and-integrations.md) (this guide) |
| Users, permissions and editions | [Users and permissions](users-and-permissions.md) (this guide) |
| Install, update, back up and troubleshoot the server | [Run the Fleet Manager server](run-the-server.md) (this guide) |

## Before you choose a workflow

Check these points before you plan a rollout or a pilot.

**Devices.** Fleet Manager works with Shelly devices that can open an Outbound
WebSocket connection. In the Shelly documentation, that is Gen2 and newer
devices. Shelly BLU sensors join through a gateway device. What you can do
with a device depends on the device. Fleet Manager asks each device which
functions it has, and shows a settings panel only when the device reports
that function. So two devices in the same fleet can
show different options.

**Network.** Every device needs a network path to the Fleet Manager server.
With HTTPS, devices use `wss://` and must trust the server's certificate.
Shelly Wall Display devices have extra rules for certificates. They are in
the [deployment guide](../../../deploy/public/deployment.md#connecting-wall-display-devices).

**Server.** The community edition runs in Docker on Ubuntu, Debian, Raspberry
Pi OS (64-bit), Arch Linux or macOS, set up by `deploy-public.sh`. Whoever
runs the server is responsible for its updates and its backups. Sizing
guidance is in the [`deploy-public.sh` reference](../reference/deploy-public-reference.md#hardware).
This review found no test results behind those numbers. Larger fleets need
tuning. See the [tuning guide](../reference/tuning.md).

**Editions.** The community edition and the hosted service share most of
the product. The differences found in the source are listed in
[Users and permissions](users-and-permissions.md#editions).

### Users and permissions

See [Users and permissions](users-and-permissions.md) for details.
People sign in with a user account. Each account gets permissions through
permission sets. Fleet Manager has eight built-in sets: `admin`, `manager`,
`editor`, `installer`, `operator`, `automation_admin`, `auditor` and `viewer`.
An administrator can limit a person's access to some locations, groups, tags
or devices. Access to a location also covers the locations inside it. The
details are in the [authorization guide](../../api/guides/03-authorization.md).

## Words used in this guide

| Word | Meaning |
|---|---|
| Device | One Shelly device in the fleet. |
| Waiting Room | Where new devices wait until someone accepts or rejects them. |
| Location | A place, such as a building, floor or room. A device sits in one location. |
| Group | A named set of devices, chosen by hand. A device can be in many groups. |
| Tag | A label. A device can have many tags. |
| Job | A task Fleet Manager runs on one or many devices, such as a firmware update. It records a result for each device. |
| Device backup | A copy of one device's settings, saved by Fleet Manager. |
| Firmware | The software that runs on the device itself. |

## Next steps

- Learn the main tasks: [Organize equipment across premises](organize-equipment.md).
- Plan an evaluation: [Evaluate Fleet Manager](evaluate-fleet-manager.md).
- Check technical requirements: [Run the Fleet Manager server](run-the-server.md).
- Build an integration: [API guides](../../api/guides/00-introduction.md).

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-05 and again on 2026-10-06. The device connection rules were read
from the code, not tried. The example is illustrative. Its steps were not run as one
tested workflow.
