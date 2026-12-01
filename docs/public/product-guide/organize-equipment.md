<!-- audience: public -->
# Organize equipment across premises

Fleet Manager has three ways to organize devices: **locations**, **groups**
and **tags**. They answer different questions, and other features use them
in different ways. This chapter helps you choose, and shows what each choice
changes.

## The short answer

| Use | When the question is | A device can have |
|---|---|---|
| Location | Where is it? | one location |
| Group | Which set of devices do we handle together? | many groups |
| Tag | What label applies to it? | many tags |

A common setup: put every device in the room or area where it is mounted.
Use groups for sets of devices that people work on together, across rooms or
buildings. Use tags for labels that cut across everything, such as `leased`
or `critical`.

## Locations: where things are

A location is a place: a site, a building, a floor, a room. Locations form a
tree. A building sits inside a site, a floor inside a building, a room inside
a floor.

You only create the levels you need. A small office may have one building
with a few rooms. A retail chain may have a country, regions, and one
building per store. There is no fixed number of levels.

Each location has a type, such as Building or Room. The type decides where
the location can sit in the tree. For example, a Room can sit in a Building,
Floor, Area or Office, but not directly in a City. The full list is in
[Location types](#location-types) below.

A device, an entity or a group can be assigned to one location at a time.
Assigning it again moves it.

Locations can also hold details such as an address, a time zone or a
currency. This guide does not describe any automatic behavior based on those
details. A location can also have a plan, where you can see its layout.

### What a location assignment changes

When a device is assigned to a location:

- **The location page lists it.** Under **Organize**, then **Locations**,
  open a location. Its **Devices** tab lists devices in that location and in
  every location inside it.
- **Energy queries and reports can use it.** Through the API, an energy
  query or report set to a location covers devices in that location and every
  location inside it. In the web app, an energy dashboard covers the whole
  fleet or one group.
- **Alert rules use it.** An alert rule set to a location applies to devices
  in that location and every location inside it.
- **Access can follow it.** An administrator can limit a person to some
  locations. That person can then reach devices assigned to those locations
  and to the locations inside them.
- **The device list can filter by it.** On the **Devices** page, the location
  filter shows devices assigned to exactly the location you pick. It does not
  include locations inside it. To see everything in a building, use the
  building's page under **Organize**.

## Groups: sets of devices you handle together

A group is a named set, chosen by hand. A device can be in many groups.
Groups do not have to follow the building layout. "All meeting room lights"
can include devices from several buildings.

Groups can also contain locations and entities, and a group can sit inside
another group. A group has a kind, such as circuit or panel, chosen from a
catalog. The kind describes what the group represents.

What a group membership changes:

- **Energy dashboards and reports.** An energy dashboard can be set to a
  group, and its reports use the same group. They cover the devices that are
  members of that group. Devices in groups inside it are not included. For a
  location added to a group, see
  [Keep it simple](#keep-it-simple-assign-devices-directly). The group view
  lists the group's own devices, and lists its sub-groups separately.
- **Alert rules.** An alert rule can be set to a group. It covers devices
  that are direct members of that group.
- **Access.** An administrator can limit a person to some groups. That
  person can then reach devices that are direct members of those groups.
- **Lists.** The Devices, Firmware and Backups pages can filter by group, so
  you can pick a group's devices for an update or a backup.

## Tags: labels

A tag is a label. A device can have many tags. Tags can also be put on
locations, groups, entities and some other items.

What a tag changes:

- **Energy queries and reports.** Through the API, a query or report set to
  a tag covers devices that carry that tag themselves.
- **Alert rules.** An alert rule can be set to a tag.
- **Access.** An administrator can limit a person to devices with some tags.
- **Lists.** The Devices, Firmware and Backups pages can filter by tag.

A tag on a location or a group does not tag the devices inside it. Only the
device's own tags count when a report, a rule or an access limit uses a tag.

## Keep it simple: assign devices directly

You can also assign a whole group to a location, or add a location to a
group. Some features follow those links and some do not:

| Link | Followed by | Not followed by |
|---|---|---|
| A group assigned to a location | Energy queries and reports for that location, alert rules for that location | Access limits, the location's **Devices** tab, the device list filter |
| A location added to a group | Energy reports for that group | The group's energy dashboard, alert rules for that group, access limits |

So an energy dashboard set to a group and a report from that dashboard can
cover different devices when the group contains a location.

The clearest setup is:

1. Assign each device to its own location.
2. Add each device to its groups directly.
3. Tag devices, not the places or groups they are in, when the tag must
   affect reports, rules or access.

Then reports, alerts, access and lists all agree on which devices are
covered.

## Worked example

This example is made up. It shows the steps, not a customer.

A company has a site "North Campus" with two buildings, A and B. Each building
has two floors with meeting rooms and offices.

1. **Create the tree.** Under **Organize**, then **Locations**, create the
   site North Campus. Create Building A and Building B inside it. Create the
   floors inside each building, and the rooms inside each floor.
2. **Place the devices.** Assign each device to the room it is mounted in.
   For example, the light switch in meeting room A-2-01 goes to that room.
3. **Group what you handle together.** Create a group "Meeting room lights"
   and add the light switches from all meeting rooms in both buildings.
4. **Label what cuts across.** Tag the rented energy meters `leased`.

Now:

- The Building A page lists every device on both of its floors.
- An energy query for Building A through the API covers the same devices.
- An alert rule for the site covers devices in both buildings.
- A firmware update can start from the "Meeting room lights" group filter.
- A facility contractor can be limited to Building B.

## Location types

There are 14 location types. They describe where a location may sit, not a
chain you must fill. "Top level" means the location can sit at the top of
the tree.

| Type | Can sit inside |
|---|---|
| Continent | top level only |
| Country | top level, Continent |
| Region / State | Country |
| County / District | Region, Country |
| City | County, Region, Country |
| Neighborhood | City |
| Campus | top level, City, Neighborhood, County, Region, Country |
| Site | top level, Campus, City, Neighborhood, County, Region, Country |
| Building | top level, Site, Campus, City, Neighborhood, County, Region, Country |
| Office / Suite | Building, Floor |
| Floor | Building, Office |
| Area / Wing | Site, Floor |
| Room | Building, Floor, Area, Office |
| Zone | Room, Area, Floor |

## Find a device

- **Search.** On the **Devices** page, type part of the device name or ID in
  the search box. Ctrl K (Cmd K on a Mac) puts the cursor in that box. The
  search button at the top of the page searches devices, sites, groups and
  settings.
- **By place.** Under **Organize**, then **Locations**, open the building or
  room. The **Devices** tab lists what is there.
- **By filter.** On the **Devices** page, filter by group, tag, location or
  online status, or sort offline devices first.

## Related reference

- [Device model](../concepts/device-model.md) and
  [categorization axes](../concepts/categorization-axes.md) for the
  underlying fields.
- [Organizations, groups and tags](../../api/guides/14-organizations-groups.md)
  for developers.

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-05 and again on 2026-10-06, including how energy queries, reports,
alert rules, access limits and the device list resolve locations, groups and
tags. The pages were not opened in a browser. The example was not run as a
tested workflow for this chapter.
