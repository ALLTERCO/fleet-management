<!-- audience: public -->
# Fleet Manager Product Guide

This guide explains what Fleet Manager does and how to use it. It is written
for the people who choose, install, run and support a Fleet Manager system.
You do not need to know the API to read it.

## Start here

- [Understand Fleet Manager](understand-fleet-manager.md): what the product
  is for, how it fits together, and what it needs. Read this first.
- [Evaluate Fleet Manager](evaluate-fleet-manager.md): how to check whether
  Fleet Manager fits your premises and devices, and how to run a pilot.

## Use Fleet Manager

| Task | Chapter |
|---|---|
| Connect devices, accept them and see their status | [Connect and monitor devices](connect-and-monitor-devices.md) |
| Find a device, and choose between locations, groups and tags | [Organize equipment across premises](organize-equipment.md) |
| Save and restore a device's settings | [Device backups](device-backups.md) |
| Update firmware on one device or many | [Firmware updates](firmware-updates.md) |
| Change device settings, change many devices at once, and understand KNX, Matter and other protocols | [Device settings and other systems](device-settings-and-integrations.md) |
| Dashboards, energy history and reports | [Dashboards, energy and reports](dashboards-energy-and-reports.md) |
| Alert rules and notification channels | [Alerts and notifications](alerts-and-notifications.md) |
| Actions, Node-RED, the API and AI tools | [Automations and integrations](automations-and-integrations.md) |
| Users, permission sets and editions | [Users and permissions](users-and-permissions.md) |
| Install, update, back up and troubleshoot the server | [Run the Fleet Manager server](run-the-server.md) |

## Reference material

The guide links to the exact reference when you need it:

- [`deploy-public.sh` reference](../reference/deploy-public-reference.md)
- [Settings reference](../reference/env-reference.md) and
  [tuning guide](../reference/tuning.md)
- [Concepts](../concepts/README.md): the device model and shared words
- [API guides](../../api/guides/00-introduction.md) for developers

## Web and print version

The same chapters are built into one web page,
`docs/generated/product-guide.html`, with search, chapter navigation and a
print layout. It opens directly from disk and needs no network. Rebuild it
with `node --import tsx backend/scripts/product-guide/render.ts`.

## How this guide is checked

Each chapter is checked against the Fleet Manager source code at a named
version. That check is listed in `guide.json` next to these files. A source
check is not the same as a tested workflow, and neither one means a feature is
in a release you have installed. Each chapter says which of these it has.
