<!-- audience: public -->
# Dashboards, energy and reports

Fleet Manager collects readings from devices, keeps their history, and shows
them on dashboards. Energy dashboards can produce downloadable reports.

## Dashboards

Open **Dashboards** to see your dashboards. Fleet Manager opens your default
dashboard, or the first one if none is set as default.

To create one, open the dashboard menu and choose **Create dashboard**. You
can also open **Manage dashboards** and choose the **+** button
(**New dashboard**). Then pick a type:

| Type | What it shows |
|---|---|
| Classic | Cards you choose, such as device controls and readings |
| Energy | Energy use, cost and related views for the whole fleet or one group |
| Environment | Environmental readings such as temperature and humidity |

From the dashboard menu you can **Duplicate** a dashboard, and choose
**Share dashboard** when your permissions allow. A dashboard holds up to 200
items (default setting).

The developer guide for dashboard templates and settings is the
[dashboards guide](../guides/dashboards.md).

## Energy

Energy dashboards use readings from Shelly energy meters and other devices
that measure energy.

**Scope.** In an energy dashboard's settings, on the **Scope** tab, **What
this dashboard covers** is **Whole fleet** or **A group**. Through the API,
an energy query can also cover a location, a tag, a list of devices or a list
of meters. See [Organize equipment](organize-equipment.md).

**How detailed the history is.** Fleet Manager keeps two kinds of energy
history:

- detailed readings, kept for a limited time set by the server operator
  (31 days in the shipped server settings);
- 15-minute totals, kept for the long term (no end date in the shipped
  server settings).

Views with steps of 15 minutes or longer (15 minutes, 30 minutes, 1 hour,
6 hours, 12 hours, 1 day, 1 week, 1 month) use the 15-minute totals. Views
with 1-minute or 5-minute steps use the detailed readings, so they only reach
back as far as those are kept.

**Cost, tariffs and carbon.** Under **Settings**, the **Energy and billing**
group has **Bill**, **Tariffs**, **Recorded bills**, **Meters**, **Carbon and
gas** and **Fix data**. A tariff can be **Single**, **Day / night**, **Time
of use**, **Live** or **Stepped blocks**. In an energy dashboard's settings, a
tariff can be assigned to the **Organisation**, a **Location**, a **Meter** or
a **Channel**. Carbon figures use an emission factor that you can set in the
dashboard's settings.

**Limits.** An energy query covers at most 365 days. A query that would
return too many rows is refused with a message to choose a coarser step or a
shorter range. It is not cut short silently.

## Reports

On an energy dashboard, choose **Report**. In the **Download report** window,
pick **What to include**, **Detail level** and **Format**, then choose
**Generate report**. The report uses the dashboard's date range, scope and
tariff.

| Report | Formats | Detail level |
|---|---|---|
| Energy summary | HTML, CSV, Excel, PDF | 15 min, hourly, daily or monthly |
| Load profile | CSV | same choices |
| Per-phase dump | CSV | same choices |

Load profile and per-phase dump are always made as CSV files. The window
also offers HTML for them, but the file is still CSV.

An energy summary has optional sections: **Demand**, **Solar**, **Battery**,
**EV** and **Tenant**. The core sections are always included. Through the
API, you can save report settings as a report template and run it again
later. Environment dashboards can also produce reports.

Reports are made in the background. When a report covers only part of the
requested period, the HTML report shows a **Partial data coverage** note,
and the API marks the result as partial.

Energy report limits (default settings):

- at most 365 days and 10,000 devices per report;
- report files are kept for 30 days, then removed;
- only the person who made a report can download it.

This review found no scheduled or emailed reports. Each report is started by
a person, or by your own software through the API.

## What was checked

This chapter was checked against the Fleet Manager source code on
2026-10-05. Screen labels were read from the source code. The pages were not
opened in a browser. No report was generated as a tested workflow for this
chapter.
Technical detail: [energy and reports](../architecture/energy-and-reports.md).
