<!-- audience: public -->
# Users and permissions

People sign in to Fleet Manager with a user account. What each person may see
and change is set by permission sets, which an administrator assigns.

## Sign-in

Fleet Manager uses Zitadel, a sign-in service that runs next to it, for user
accounts and passwords. On the first install, `deploy-public.sh` creates a
Fleet Manager administrator (`fm-admin`), a platform administrator and a
Zitadel root account. It generates their passwords and saves them in
`initial-credentials.txt` in the server's state folder. Keep that file safe.

A separate "dev mode" login exists for development only. It is off unless
the server is started in dev mode. Do not use it in production. See
[dev-mode authentication](../guides/dev-mode-authentication.md).

## Add a user

Open **Settings**, then **Users** (under **Users & access**). Choose
**New user** and enter the email, user name, first name and last name.
Choose a **Role**, which is a permission set. Under **Advanced** you can
limit the role to part of the fleet. You can also add the user to user
groups.

- If you set a **Temporary password**, the user signs in with it. By default
  the user must change it at first sign-in.
- If you leave the password empty, the web app offers a setup email instead.
  Sending email needs the sign-in service's mail (SMTP) settings, which are
  empty in a new community edition install.
- **Reset password** sends a password reset email. It also needs those mail
  settings.

A role is required when you create a user. A user without any role can sign
in to Zitadel but is refused by Fleet Manager.

## Permission sets

Fleet Manager calls permission sets **personas**. The **Role** field shows
them. There are eight built-in ones:

| Persona | What it allows |
|---|---|
| Admin | Full access to settings, users, devices and operations. |
| Manager | Manage day-to-day operations, devices and content. Cannot manage users or access permissions. |
| Editor | View and update existing operational information. Cannot create or delete items. |
| Installer | Set up devices, approve new devices, and place them in groups and locations. |
| Operator | Monitor and control devices, acknowledge alerts, and run automations. |
| Automation Admin | Create, manage and run automations, with read-only access to the fleet information they use. |
| Auditor | Review fleet information and the access audit log without making changes. |
| Viewer | View fleet information without making changes. |

An administrator can create custom personas under **Settings**, then
**Personas**. Users can also be put in **Groups** (user groups, under
**Settings**) so a persona is assigned once for many people.

### Limit access to part of the fleet

A persona can be assigned for the whole organization, or limited to some
locations, device groups, tags or devices, and to some other items such as
dashboards or reports. Each built-in persona has a fixed list of limits it
accepts.

- A location limit covers devices assigned to that location and to the
  locations inside it.
- A group limit covers the group's direct device members.
- A tag limit covers devices that carry the tag.

Giving **Admin** or **Manager** for the whole organization is treated as high
risk: Fleet Manager requires a reason for that grant. For a service user it
also requires an end date. When you create a user with one of these roles,
Fleet Manager fills in the reason for you.

### See who did what

The **Audit log** is under **Settings**, then **Monitoring**, then **Logs &
audit**, on the **Audit log** tab. Administrators, auditors and anyone given
read access to the audit log can open it.

### Keys for software

**Settings**, then **Connect your AI** explains how AI tools connect. Keys
for them are made on the **Users** page: a service user gets a role, and its
key can only narrow that role, never widen it. A key lasts from 1 to 365
days, and the key text is shown once.

## Editions

Fleet Manager is built as a community edition, which you run yourself, and
as a hosted service. The source code shows these points about the community
edition:

| Topic | Community edition |
|---|---|
| Organizations | Set up as one organization per server. |
| Grafana charts | Not included. |
| Alexa voice control | Not available. It works only in hosted deployment modes. |
| Adding devices by local network address | Allowed by default. Hosted deployment modes block it unless the operator allows it. |
| Installation and updates | You run `deploy-public.sh`. |

Apart from these, the community edition contains the same backend and web app
source code. Some optional plugins are not included. Hosted service terms are
not described in this guide.

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-05. Sign-in and user creation were not run as a tested workflow for
this chapter. Whether the setup and reset emails arrive depends on the
sign-in service and its mail settings, which were not tested.
