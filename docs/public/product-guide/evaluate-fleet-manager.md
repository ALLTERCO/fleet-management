<!-- audience: public -->
# Evaluate Fleet Manager

This chapter helps you decide whether Fleet Manager fits a real need. It is
for a customer team, and for anyone who helps a customer evaluate it. It
explains what to find out, what to show, and what a pilot should prove. The
product facts live in the other chapters. This chapter links to them instead
of repeating them.

## When Fleet Manager is useful

Fleet Manager is useful when Shelly devices have become a fleet: many
devices, in several places, looked after by more than one person. Typical
signs:

- People open devices one by one to check them or change them.
- Nobody can say quickly which devices are offline or on old firmware.
- A replaced device has to be set up again by hand.
- Different people should see or change different buildings.
- Energy use has to be reported per building or per area.

If you have a handful of devices and one person looks after them, the
device's own web page or app may be enough.

## What Fleet Manager adds, and what it depends on

Fleet Manager adds one place to see, organize and operate the devices:
inventory and status, locations, groups and tags, firmware updates and
backups across many devices, alerts, dashboards and energy reports, and
permissions per person. See [Understand Fleet Manager](understand-fleet-manager.md).

It depends on:

- **The devices.** What Fleet Manager can do with a device depends on the
  device model and firmware. See
  [Device settings and other systems](device-settings-and-integrations.md).
- **The network.** Each device must reach the Fleet Manager server.
- **A server and someone to run it.** With the community edition, you run
  the server: install, update, back up. See
  [Run the Fleet Manager server](run-the-server.md).
- **Other systems you already use.** An email server or Teams channel for
  alerts, a KNX installation or a Matter controller for those protocols.
  Fleet Manager does not replace them.

Fleet Manager does not replace a building management system, a KNX or Matter
controller, or the device firmware. It manages the Shelly devices.

## Facts for the first conversation

| Topic | What is known | Where to read more |
|---|---|---|
| Devices | Shelly devices that can open an Outbound WebSocket connection (Gen2 and newer, per the Shelly documentation). Functions vary by model. | [Understand Fleet Manager](understand-fleet-manager.md#before-you-choose-a-workflow) |
| Connection | Devices connect out to the server. The server does not need to reach into the device network. | [How devices connect](understand-fleet-manager.md#how-devices-connect) |
| New devices | New devices wait in the Waiting Room until someone accepts them. A device added by IP address or network scan can join without waiting. | [How a device joins](connect-and-monitor-devices.md#how-a-device-joins) |
| Sign-in and access | People sign in through Zitadel. Permissions can be limited to locations, groups, tags or devices. | [Users and permissions](users-and-permissions.md#limit-access-to-part-of-the-fleet) |
| Where data is kept | In the Fleet Manager database and server storage. With the community edition, that is your server. | [Device backups](device-backups.md#where-backups-are-stored) |
| Server backup | The server operator backs up the database and secrets with `deploy-public.sh`. Device backup files need a separate copy. | [Back up the server](run-the-server.md#back-up-the-server) |
| Scale | The deployment reference gives sizing guidance. This review found no test results behind those numbers. Larger fleets need tuning. No capacity is guaranteed by this guide. | [`deploy-public.sh` reference](../reference/deploy-public-reference.md#hardware), [tuning guide](../reference/tuning.md) |
| License | The community edition source is published under the Apache License 2.0. Hosted service terms are not covered here. | `LICENSE` in the community edition |
| Security reports | Report suspected vulnerabilities privately as described in the security policy. | `SECURITY.md` in the community edition |

Costs, support commitments and hosted service terms are not described in
this guide. Ask your Shelly contact for the current terms.

## Discovery checklist

Find out these facts before you plan a demonstration or a pilot:

- **Devices.** Which Shelly models and how many? Which firmware versions?
  Any non-Shelly equipment the customer expects to manage?
- **Premises.** How many sites and buildings? How are they divided: floors,
  rooms, areas?
- **People.** Who installs devices, who operates them day to day, who runs
  the server, who decides? Who should see or change which buildings?
- **Network.** Can every device reach a server address? Is HTTPS required?
  Are there Shelly Wall Display devices?
- **Hosting.** Will the customer run the community edition, or use a hosted
  service?
- **Current work.** Which task takes the most effort today? What happens when
  it goes wrong: a missed alarm, a site visit, a wrong bill?
- **Other systems.** KNX, Matter, Modbus, MQTT, email, Teams, Node-RED,
  Grafana or the customer's own software. Which of them must work with the
  devices, and which with Fleet Manager? The community edition does not
  include Grafana.

## A conversation and demonstration route

Adapt this route to the customer. Use a test environment, not the customer's
production devices, unless the customer agrees in writing.

1. **Establish the environment.** Confirm the devices, premises, people and
   tools from the discovery checklist.
2. **Find the task that costs effort.** Ask what consumes time today, and
   what it costs when it fails.
3. **Explain the workflow.** Use the matching chapter in plain words. Say what
   Fleet Manager does, what the device does, and what another system does.
4. **Show it step by step.** Use one of the demonstrations below. Show how
   the result is checked, not only how it is started.
5. **Explain requirements and limits.** Online devices, model support,
   restarts, and what happens on failure.
6. **Agree what a pilot must prove.** Write down the success criteria before
   the pilot starts.

## Demonstrations

Each demonstration needs a test Fleet Manager server with a few accepted
Shelly devices. Steps are described in the linked chapters.

**Find and organize devices.** Create a site, a building and two rooms.
Assign devices to the rooms. Create a group across both rooms. Show that the
building page lists both rooms' devices, and that the device list filter by
room shows only that room. See [Organize equipment](organize-equipment.md).

**Back up and restore a device.** Back up two devices. Change a setting on
one, then restore its backup. Show the device restart and check that the
setting is back. Point out that this is not a backup of Fleet Manager itself.
See [Device backups](device-backups.md).

**Update firmware and check the result.** Unplug one device and show that
the Firmware page does not offer it. Start an update for several online
devices. Show the job: the reported version for each updated device. Explain
that a device that is offline when its turn comes fails, and is retried
later. See [Firmware updates](firmware-updates.md).

**Explain a protocol boundary.** On a device with KNX, open its KNX section.
Show which settings Fleet Manager changes, and explain that the device talks
to the KNX installation through a KNX IP router. See
[Device settings and other systems](device-settings-and-integrations.md#example-knx).

## Questions customers ask

These are questions to prepare for. They are not a record of what customers
have asked.

**Does Fleet Manager control our KNX installation?** No. It can change the
KNX settings of a Shelly device that supports KNX. The device takes part in
the KNX installation. Your KNX tools set up the rest.

**What happens when a device is offline?** Fleet Manager shows it offline
and cannot send it commands. The Firmware and Backups pages offer only
online devices. A device that is offline when its turn comes in a job fails,
and can be retried later. See [When something is offline](understand-fleet-manager.md#when-something-is-offline).

**What happens if the Fleet Manager server stops?** The devices keep running
their own settings and schedules. Fleet Manager cannot send commands or
collect readings until it is back.

**How do we know an update worked?** Each device's result shows whether it
reported new firmware afterwards. See
[What proves an update succeeded](firmware-updates.md#what-proves-an-update-succeeded).

**Can we restore many devices at once?** You can restore one backup to
several devices of the same model. There is no single step that restores
each device's own backup across many devices. See
[Restore a backup](device-backups.md#restore-a-backup).

**Can we limit what a contractor sees?** Yes, by location, group, tag or
device. See [Users and permissions](users-and-permissions.md#limit-access-to-part-of-the-fleet).

## Plan a pilot

A pilot should test the customer's own devices and tasks, at small scale.

**Before the pilot,** write down:

- the device models and how many;
- the tasks to test, for example "update firmware in one building";
- how the task is done today, and how long it takes, measured or estimated
  by the customer;
- the success criteria, for example "every update has a per-device result
  the team trusts";
- who does each step, and who decides at the end.

**During the pilot,** record what happened: which steps worked, which failed,
what had to be fixed, and what the team found unclear.

**After the pilot,** compare the record with the criteria. List the gaps that
are still open, and which of them block a decision. Do not turn a small
pilot into a general promise about time saved or fleet size.

## What was checked

The facts in this chapter come from the linked chapters and their sources,
checked on 2026-10-05 and again on 2026-10-06. The demonstrations and pilot
plan are proposals. They have not been run as a recorded demonstration.
