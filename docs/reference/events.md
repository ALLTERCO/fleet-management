<!-- audience: public -->
# Events

Fleet Manager sends events in the form of notifications using the [JSON-RPC 2.0 specification](https://www.jsonrpc.org/specification). There are two types of events:

1. Related to Fleet Management
2. Related to the connected Shelly devices

## Fleet Manager Events

### System.Config

`System.Config` (formerly `FleetManager.Config`) is reserved for Fleet Manager config-bucket updates.

> **Note:** No emitter currently exists in `backend/src/`: this event is reserved for future use. The shape below documents the intended payload once emission is wired up.

```typescript
interface Config extends Basic {
    method: "System.Config";
    params: {
        name: "main";
        config: any;
    };
}
```

## Shelly Events

> **Note on `params.metadata`:** all device-scoped events
> (`Shelly.*`) are dispatched through `EventDistributor` and gain a
> `metadata` field of shape
> `{ groups: Array<{id: number; name: string}> }` listing the groups
> that own the device. The type definitions below show the
> emitter's payload; `metadata` is added at distribution time. Verified
> live for `Shelly.Status` and `Shelly.Message`.

### Shelly.Connect

Type definition:

```typescript
interface Connect extends Basic {
    method: "Shelly.Connect"
    params: {
        shellyID: string
        device: {
            shellyID: string,
            source: string,
            info: any,
            status: any,
            settings: any,
            kvs: Record<string, string>
        }
    }
}

```

### Shelly.Disconnect

Type definition:

```typescript
interface Disconnect extends Basic {
    method: "Shelly.Disconnect"
    params: {
        shellyID: string
    }
}
```

### Shelly.Delete

Type definition:

```typescript
interface Delete extends Basic {
    method: "Shelly.Delete"
    params: {
        shellyID: string
    }
}
```

### Shelly.Info

Type definition:

```typescript
interface Info extends Basic {
    method: "Shelly.Info",
    params: {
        shellyID: string,
        info: any
    }
}
```

### Shelly.Status

Type definition:

```typescript
interface Status extends Basic {
    method: "Shelly.Status"
    params: {
        shellyID: string
        status: any
        metadata: { groups: Array<{id: number; name: string}> }
    }
}
```

### Shelly.Settings

Type definition:

```typescript
interface Settings extends Basic {
    method: "Shelly.Settings"
    params: {
        shellyID: string
        settings: any
    }
}
```

### Shelly.Message

Type definition:

```typescript
interface Message extends Basic {
    method: "Shelly.Message"
    params: {
        shellyID: string
        message: ShellyMessageIncoming
        req?: ShellyMessageData
        metadata: { groups: Array<{id: number; name: string}> }
    }
}
```

`req` is the JSON-RPC request that was send to the device. If the `req` object is `undefined` this means the Shelly device is sending a notification. If `req` is present, the Shelly device is responding to a command that was been send over Fleet Manager.

### Shelly.KVS

Type definition:

```typescript
interface KVS extends Basic {
    method: "Shelly.KVS"
    params: {
        shellyID: string,
        kvs: Record<string, string>
    }
}
```

### Shelly.Presence

Type definition:

```typescript
interface Presence extends Basic {
    method: "Shelly.Presence"
    params: {
        shellyID: string
        presence: "online" | "offline" | "pending"
    }
}
```

### Shelly.PresenceTrack

Type definition:

```typescript
interface PresenceTrack extends Basic {
    method: "Shelly.PresenceTrack"
    params: {
        shellyID: string
        objects: Array<{
            id: number
            x: number
            y: number
            z: number
            minz: number
            maxz: number
        }>
        ts: number
    }
}
```

### Shelly.OtaProgress

Type definition:

```typescript
interface OtaProgress extends Basic {
    method: "Shelly.OtaProgress"
    params: {
        shellyID: string
        event: "ota_begin" | "ota_progress" | "ota_success" | "ota_error"
        progress_percent?: number
        msg?: string
    }
}
```

## Entity Events

### Entity.Added

Type definition:

```typescript
interface Added extends Basic {
    method: "Entity.Added"
    params: {
        entityId: string
    }
}
```

### Entity.Removed

Type definition:

```typescript
interface Removed extends Basic {
    method: "Entity.Removed"
    params: {
        entityId: string
    }
}
```

### Entity.Event

Type definition:

```typescript
interface Event extends Basic {
    method: "Entity.Event"
    params: {
        entityId: string
        event: "single_push" | "double_push" | "triple_push" | "long_push"
    }
}
```

### Entity.StatusChange

Type definition:

```typescript
interface StatusChange extends Basic {
    method: "Entity.StatusChange"
    params: {
        entityId: string
        status: any
    }
}
```

## BT Home Events

### BTHome.DiscoveryResult

Type definition:

```typescript
interface DiscoveryResult extends Basic {
    method: "BTHome.DiscoveryResult"
    params: {
        type: string
        mac: string
        shellyID: string
    }
}
```

### BTHome.DiscoveryDone

Type definition:

```typescript
interface DiscoveryDone extends Basic {
    method: "BTHome.DiscoveryDone"
    params: {
        shellyID: string
        discoveredDevicesCount: number
    }
}
```

## Console Events

### Console.Log

Server log lines are platform lines by default. A line reaches a tenant only
when the server wrote it for that tenant to read, as a tenant-safe line. Any
other line is platform-wide, even one written while the server works for a
tenant: its text can hold request params, error text or internal state. The
server sets the tenant of a line from what it already knows (the caller of an
RPC, the tenant a background job runs for, the owner of a device). It never
reads the tenant from the message text.

Tenant-safe lines hold a fixed name, a stable code and, for a device, the
device id. They never hold error text, params or SQL:

- A failed RPC, over HTTP or WebSocket: `RPC failed method:[...] code:[...]`.
  The method is the registered name the call resolved to, or `unknown`. The
  code is the one the caller already received.
- Failed background work for a tenant: `event:[...] code:[...]`, and
  `device:[...]` when it is about one device. Events: `alert_sweep_failed`,
  `alert_evaluation_failed`, `alert_state_load_failed`,
  `baseline_rebuild_failed`, `device_access_recheck_failed`,
  `device_message_failed`, `outbox_task_failed`. The code is an RPC code, a
  database code (SQLSTATE) or a system code, else `none`.
- Lines lost when the buffer is full: `event:[log_lines_dropped] count:[...]`,
  once per flush for each tenant that lost lines.

The detailed line for the same failure is written too. It names the caller's
tenant, so the platform admin of that tenant finds it, but it is never
tenant-safe. A caller who may cross tenants, or one with no known tenant, gets
only the detailed line.

Who receives a line (one rule, used for delivery and for `canViewServerLogs`):

- Trusted internal listeners and platform admins who may cross tenants: every
  line.
- A platform admin pinned to one tenant: every line of that tenant, and every
  line with no tenant. An install that serves one client organization pins
  every platform admin to it, and that admin operates the install.
- A tenant admin with full tenant authority: the safe lines of its own tenant.
- A session that reads some devices: the safe lines of the devices it can read.
- Any other session: no line.
- On a one-organization install, or in dev mode, the tenant admin is the
  operator: it gets every line of its own tenant and every line with no tenant.
  It never gets another tenant's lines. Once a dev install holds a second
  tenant, no tenant admin gets the lines with no tenant any more, since such a
  line could be about either. Fleet refuses to start in dev mode in SaaS mode,
  or when `FM_PLATFORM_ORG_ID` and `FM_CLIENT_ORG_ID` name different
  organizations.

Support activity is visible to the customer. When a pinned platform admin's
own call fails in a tenant, that tenant's admin gets the safe line (method and
code) like for any other caller in the tenant. It does not say who made the
call.

Each Fleet process delivers its own lines to its sockets, and publishes them
once per flush to the other processes over Redis. Every process routes them
with the same rule, so an admin sees the lines of every process. This is best
effort: a process that is disconnected from Redis misses the lines published
meanwhile. stdout and the audit log are the durable record.

A grant change (role, persona, assignment, credential) ends the user's resume
window. The browser then resyncs instead of replaying lines that were routed
under the old grant.

The payload carries no tenant or device id. Secrets are masked and CR and LF
are encoded in the text before the line is sent. `User.GetMe` returns
`canViewServerLogs`, true when the session can receive any line; the UI shows a
no-access state when it is false.

Single-entry type definition:

```typescript
interface Log extends Basic {
    method: "Console.Log"
    params: {
        coloredPart: string
        log: string
        color: string
    }
}
```

The same event name is also emitted in batch form with:

```typescript
{
    method: "Console.Log",
    params: {
        batch: Array<{ coloredPart: string; log: string; color: string }>
    }
}
```

## Waiting Room Events

### WaitingRoomEvent.Accepted

Type definition:

```typescript
interface Accepted extends Basic {
    method: "WaitingRoomEvent.Accepted"
    params: {
        id: number
    }
}
```

Current backend code also emits a batched variant with the same method name and `params: { ids: number[] }` for accept-all flows.

### WaitingRoomEvent.Denied

Type definition:

```typescript
interface Denied extends Basic {
    method: "WaitingRoomEvent.Denied"
    params: {
        id: number
    }
}
```

## Application domain events

These events fire on application-level state changes (not device
status). Subscribe via `System.Subscribe({events: [...]})`.

### Alert events

| Name | When | Payload |
| --- | --- | --- |
| `Alert.Created` | An alert instance is created (rule fired). | `{id, ruleId, severity, subjectType, subjectId, ...}` |
| `Alert.Updated` | An instance state changes (acked, silenced, unsilenced). | `{id, state, ...}` |
| `Alert.Resolved` | An instance resolves (auto or manual). | `{id, resolution}` |

### Notification events

| Name | When | Payload |
| --- | --- | --- |
| `Notification.Created` | A notification item lands in a user's inbox. | `{id, userId, sourceAlertId?, ...}` |
| `Notification.ReadStateChanged` | Inbox item's read state flipped. | `{id, read}` |
| `Notification.DeliveryUpdated` | A delivery job advanced (queued → in-flight → succeeded/failed/dead). | `{jobId, status, attempts}` |

### Channel events

| Name | When | Payload |
| --- | --- | --- |
| `Channel.AutoDisabled` | A channel hit consecutive-failure threshold and was auto-disabled. | `{channelId, reason, lastError}` |
| `Channel.HealthReset` | An admin called `Channel.ResetHealth`. | `{channelId, by}` |

### Scope events (Group / Location / Tag / Organization / Dashboard)

| Name | When | Payload |
| --- | --- | --- |
| `Group.Created` / `Group.Updated` / `Group.Deleted` | CRUD on a group. | `{id, name?}` |
| `Group.MembersAdded` / `Group.MembersRemoved` | Group membership change. | `{id, members: [...]}` |
| `Location.Created` / `Location.Updated` / `Location.Deleted` | CRUD on a location. | `{id, name?}` |
| `Location.AssignmentSet` | A device or entity was assigned to a location. | `{subjectType, subjectId, locationId}` |
| `Location.AssignmentRemoved` | A device or entity was removed from a location. | `{subjectType, subjectId, locationId}` |
| `Tag.Created` / `Tag.Updated` / `Tag.Deleted` | CRUD on a tag. | `{id, key?}` |
| `Tag.Assigned` / `Tag.Unassigned` | Tag assignment changed. | `{id, subjects: [...]}` |
| `Dashboard.Created` / `Dashboard.Updated` / `Dashboard.Deleted` | CRUD on a dashboard. | `{id, name?}` |
| `Dashboard.ItemsChanged` / `Dashboard.SettingsChanged` | Layout / settings edit. | `{id}` |
| `Organization.ProfileUpdated` | Org profile patched. | `{id}` |

### BTHome auxiliary events

| Name | When | Payload |
| --- | --- | --- |
| `BTHome.ControlLearning` | A `BTHome.Control.StartLearning` flow received a broadcast. | `{shellyID, state}` |
| `BTHome.ControlsUpdated` | Learned-control list changed (add / delete). | `{shellyID}` |

### WaitingRoom events

`WaitingRoomEvent.Accepted` and `WaitingRoomEvent.Denied` fire when a
pending device passes through the waiting-room queue (see §2).
