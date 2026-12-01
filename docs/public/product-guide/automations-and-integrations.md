<!-- audience: public -->
# Automations and integrations

Automation can happen in three places. Knowing which one you use tells you
what keeps working when something is offline.

| Where it runs | Examples | Needs Fleet Manager to be running |
|---|---|---|
| On the device | The device's own schedules, scripts and webhooks | No |
| In Fleet Manager | Alert rules | Yes |
| In the web app | Actions | Yes, and the web app must be open |
| In the Node-RED add-on | Node-RED flows | Yes, both Node-RED and Fleet Manager |

Device schedules, scripts and webhooks are stored on the device. Fleet
Manager lets you view and change them from the device's settings. See
[Device settings and other systems](device-settings-and-integrations.md).

## Automations area

Open **Automations**. You see the tabs you have access to:

- **Actions**: saved commands you run on demand. An action names target
  devices and the command to send, for example to switch outputs on. Press
  **Run** to send it. Run from the list, you see how many devices succeeded
  or failed. Run from the action's own view, you see each device's answer.
- **Variables**: named values you reuse in actions, written as `${NAME}`.
  A name uses letters, digits and `_`. An unknown name is left as written.
- **Node-RED**: shown when the Node-RED add-on is on and you may edit
  automations.
- **Grafana**: shown only when the server has Grafana configured and you have
  Grafana access. The community edition does not include or start Grafana.

Your browser sends an action's commands to all target devices at once. If an
action has several steps, they also go out at the same time, not one after
another. A device that is offline returns an error in the results. Nothing is
queued for later.

## Node-RED add-on

Node-RED is a visual flow editor. Fleet Manager can run it as an add-on in its
own container, next to the server. On a community edition server, the server
operator turns it on with `deploy-public.sh up --nodered`. The choice is kept
for later starts. `--no-nodered` turns it off.

**Access.** The editor opens inside Fleet Manager, under **Automations**,
then **Node-RED**, for people with permission to edit automations. The
**Flows** view lists flows and turns them on or off; it also works on a
phone. The **Editor** view works best on a large screen.

**What flows may do.** Flows act through a service account with limited
rights. By default it can read and control devices, read and save actions
and variables, read groups, locations, tags and dashboards, and send a
message through a notification channel. It cannot change groups, locations
or tags. It is also blocked from some things whatever its rights say: a
device's network, cloud and security settings, device scripts, firmware
updates, users and access, and notification setup. Other device settings
can be changed through device commands.

**Calls from other systems.** An outside system can start a flow by calling
a hook address on the Fleet Manager server with a shared secret. Defaults:
up to 256 KB per call and 60 calls per minute from one address.

**Backups.** `deploy-public.sh backup-nodered` saves the flows, their
encrypted credentials and their stored context. It keeps the newest 5.
Node-RED stops for a moment during the backup. The credentials are encrypted
with a secret kept in the server's state, not in the flow backup. Keep the
server state backup too. See
[Run the Fleet Manager server](run-the-server.md#back-up-the-server).

## The API

The web app works through the Fleet Manager API. Your own software can use
the API with the permissions of the user whose credentials it holds. Start
with the [API guides](../../api/guides/00-introduction.md).

## AI tools (MCP)

AI assistants can use Fleet Manager through MCP, a standard way for AI tools
to call other systems. Open **Settings**, then **Connect your AI**, to see the
address and the steps to create an MCP key. You need the right to change the
organization to open that page. A key has a level: read, write or full. The
level only limits what the key's owner can already do.

These changes wait for a person to say yes: destructive changes, anything
that gives out access, and starting or changing an automation. For
destructive changes and automations, the person can choose not to be asked
again for that same change. For access, they are always asked.

Each organization has an on and off setting for MCP. It is on unless changed
through the API. This review found no switch for it in the web app.
Details: [AI and MCP](../../reference/ai-and-mcp.md).

## Plugins

Fleet Manager can load plugins that add server features and pages. They are
listed under **Settings**, then **Plugins**, for administrators. A plugin
runs inside the Fleet Manager server with full trust, so uploading or
removing a plugin needs a platform administrator. On a hosted service, that
is the provider. Developer guide: [plugins](../../reference/plugins.md).

## What was checked

Every statement in this chapter was checked against the Fleet Manager source
code on 2026-10-05. Node-RED, MCP, plugins and actions were not run for this
chapter.
