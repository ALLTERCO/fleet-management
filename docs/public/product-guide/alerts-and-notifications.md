<!-- audience: public -->
# Alerts and notifications

An alert rule watches devices or readings. When the condition is met, Fleet
Manager opens an alert and can send a notification through a channel, such as
email or Teams. Most alerts close by themselves when the condition ends.

## Where to find alerts

Open **Settings**. The **Alerts** group has four pages:

| Page | What it is for |
|---|---|
| Inbox | Active and resolved alerts. Filter them, select several, then mark read, silence or resolve. |
| Alerts | Create and edit alert rules. |
| Channels | Set up where notifications go, and test them. |
| Templates | Change the wording of notification messages. |

## What a rule can watch

Fleet Manager has 25 rule types. When you create a rule, the picker groups
them like this:

| Group | Rule types |
|---|---|
| Safety | Smoke alarm, Flood alarm, Motion detected |
| Connectivity | Device offline, Device back online, Heartbeat missed, Device key ends soon |
| Measurement | Battery below threshold, Sensor threshold, Sensor state, Energy consumption, Energy-cost budget, Approaching a new demand peak, Rate of change, Stuck sensor, Anomaly band |
| Operations | Firmware update failed, Backup failed, Automation failed, System health, Grafana alert, Daily record incomplete, Composite (AND/OR/NOT), Categorical change, Device pushes event |

A rule applies to a device, one sensor on a device, a group, a location or a
tag. Not every rule type accepts every target. A rule set to a location
covers devices in that location and in every location inside it. See [Organize equipment](organize-equipment.md).

Smoke and flood alarms are critical by default. Most other types are
warnings, and a few are information only.

## How a device offline alert works

When a device disconnects, Fleet Manager waits for the time set in the rule,
from 30 seconds to 24 hours. If the device comes back within that time, no
alert is raised. When the time ends, Fleet Manager checks again before it
raises the alert.

Battery devices that sleep are not called offline before their own wake-up
period has passed. Bluetooth sensors are judged through their gateway.

The alert closes when the device reconnects.

See [Connect and monitor devices](connect-and-monitor-devices.md#see-device-status)
for how quickly a lost connection is noticed.

## When alerts close

Most alerts close on their own when the condition ends, for example when a
temperature returns to normal. These alert types do not close on their own.
A person closes them: Firmware update failed, Backup failed, Automation
failed, Energy-cost budget, Categorical change and Device pushes event.

Grafana alert and System health close when their source reports that the
problem is resolved. A person can also close them.

## Rule options

A rule can also set:

- **Active hours** (**Only at set times**). Outside these hours the rule
  does not raise new alerts. An alert raised inside the hours can still close
  outside them.
- **Don't repeat within** and **Wait between**, to avoid repeated alerts.
- **Delivery**: **Right away**, or **Batch**, which collects in-app inbox
  items and delivers them every set number of minutes.
- **Only tell me once**, **Auto-resolve**, and a **Runbook link** to your own
  instructions.

## Channels

In **Channels**, choose the **+** button (**New channel**). The web app
offers these types: Email, Slack, Teams, Telegram, Push (FCM), Signed webhook
and Webhook. Each channel has a **Test** button. SMS and voice calls exist in the code but are
not available in the web app.

Setup guides: [email](../guides/smtp-setup.md),
[Microsoft Teams](../guides/teams-setup.md) and
[Telegram](../guides/telegram-setup.md).

### What happens when sending fails

- Fleet Manager tries to send each notification up to 6 times, then gives up
  on it.
- When 10 notifications in a row fail on a channel (each after all its
  tries), the channel is turned off automatically. Its card on the Channels
  page shows **Disabled** and a **Reset health** button. The **Health**
  filter has an **Auto-disabled** option. Each successful send resets the
  count.
- When a service asks Fleet Manager to slow down, it waits as asked.

### Many alerts at once

Fleet Manager groups alerts so that a large event does not flood your
channels. By default it waits 60 seconds to collect related alerts, then
sends one message. The first message for a critical alert is sent without
that wait. Above 25 alerts, the message becomes a summary. The details are
in the [alert grouping guide](../guides/alerts-grouping.md).

When an alert closes on its own, Fleet Manager edits the Telegram message it
sent before, instead of sending a new one, when it can. Email, Teams and
Telegram messages contain a link to open the alert only when the server
operator has set the address for these links.

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-05. Screen labels were read from the source code. The pages were not
opened in a browser. No alert or notification was sent as a tested workflow
for this chapter.
