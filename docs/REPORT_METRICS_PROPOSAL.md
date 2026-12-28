# Proposal: configurable report metrics and totals

Status: Part 2 (`sumOf`) is built, with its migration and WHM seed. Part 1 (metric mapping) is still proposed. (28 December 2026)

## Summary

Two settings replace the WHM-specific rules in the code:

1. **Metric mapping** says which report field feeds a dashboard metric, such as PGA.
2. **`sumOf` on a report field** says which other fields are added up to produce it.

Each tenant can then choose its own report names, field names and totals without a code change.

## The problem

| Rule in the code today | What goes wrong |
|---|---|
| The dashboard finds the Sunday report by `functionName = 'whmSundayService'`, or by the name `Sunday Service Report` | Another tenant may use a different function and name |
| The dashboard reads a field called `pga` | The generic seeded Sunday report uses `totalAttendance`, so its charts are empty |
| Totals are calculated only when `functionName` is `whmSundayService` | Changing `functionName` stops `pga` and `salvations` being calculated |
| The fields to add up are fixed lists (`PGA_FIELDS`, `SALVATION_FIELDS`) in `reports.service.ts` | A new service slot, such as `3Sv`, is left out of PGA until a developer adds it |

### Why target category is not enough on its own

Four WHM reports target the `Location` category: both Sunday reports, Annual Salvations & Baptisms, and Monthly Location Categorization. The monthly report also has a `pga` field, so its figures could be mixed into the weekly trend.

Target category is still useful as a check when choosing a default mapping. Use the category's `purpose` (`location`), because tenants can name their categories differently.

## Part 1: choose which field feeds the dashboard

Use the existing `ReportMetricFieldMap` table. It is currently empty and no code uses it.

| Tenant | Report | `metricKey` | `reportFieldName` |
|---|---|---|---|
| Worship Harvest | 2, Sunday Service Report (inactive) | `pga` | `pga` |
| Worship Harvest | 6, Sunday Service Report2 | `pga` | `pga` |
| Example tenant | Its Sunday report | `pga` | `totalAttendance` |

- The dashboard reads every report mapped to `pga` for the current tenant.
- Inactive reports stay mapped, so replacing a form keeps its history.
- A new report is mapped automatically if it is weekly, targets a category with purpose `location`, and has a `pga` field. An admin can change this.
- If nothing is mapped, the dashboard shows an empty state instead of a "not found" error.

## Part 2: choose which fields are added up

Add one optional column to `ReportField`:

```ts
/** Names of fields on the same report that are added up to give this value. */
@Column({ type: 'jsonb', nullable: true })
sumOf: string[] | null;
```

An admin sets it in the report JSON they already edit on the Report Configuration page:

```json
{
  "name": "pga",
  "label": "Total",
  "type": "number",
  "hidden": true,
  "sumOf": ["1Sv", "2Sv", "YXP", "kids", "local", "hc1", "hc2"]
},
{
  "name": "salvations",
  "label": "Total Salvations",
  "type": "number",
  "hidden": true,
  "sumOf": ["Salv-Enc", "Salv-YXP", "Salv-IH", "Salv-MC", "Salv-Oth"]
}
```

To count a third service, add the `3Sv` field and include `"3Sv"` in the `sumOf` list for `pga`.

### On submission

This replaces `computeSundayServiceTotals` and works for any report, whatever its `functionName`:

```ts
private computeTotals(
  data: Record<string, any>,
  fields: ReportField[],
): Record<string, string> {
  const totals: Record<string, string> = {};
  for (const field of fields) {
    if (!field.sumOf?.length) continue;
    totals[field.name] = String(
      field.sumOf.reduce(
        (total, name) => total + (parseFloat(String(data[name] ?? 0)) || 0),
        0,
      ),
    );
  }
  return totals;
}
```

- A field with `sumOf` is always calculated by the server, and replaces any value sent by the client.
- A field without `sumOf` keeps the value the user typed.
- Blank values count as 0, as they do today.

### Checks when a report is saved

Reject the change with a clear message if:

- `sumOf` is not a list of field names, or contains duplicates
- the total or any field it adds up is not a `number` field
- a listed field does not exist on the report, including after a rename or removal
- a total includes itself or another total, which avoids loops and ordering problems

Apply the same checks when creating and updating a report. Also add `sumOf` to `EDITABLE_FIELD_KEYS`; otherwise updates will ignore it.

### Past submissions

Totals are stored when a report is submitted. Changing `sumOf` affects new submissions only, so past figures do not change. Recalculating history should be a separate, deliberate action.

## Migration

1. Add the nullable `sumOf` column to `report_field`.
2. For reports using `whmSundayService`, fill `sumOf` from the current fixed lists, keeping only fields that exist on that report. Set it for `salvations` only where breakdown fields exist.
3. Add the `pga` metric mappings: `pga` for WHM Sunday reports, and `totalAttendance` for generic Sunday reports.
4. Update the seeds so new tenants start with both settings.

Existing submissions are not changed.

Merging to `develop` or `master` runs migrations automatically on staging or production, so review the migration before merging.

## Build order

| Step | Work | Result |
|---|---|---|
| 1 | `sumOf` column, checks, calculation and tests | Totals are configurable in the report JSON |
| 2 | Metric mappings, dashboard lookup and tests | The dashboard works with any report or field name |
| 3 | Migration and seeds | Existing and new tenants are set up |
| 4 | Admin controls: an "Add up these fields" multi-select and a "Use as dashboard PGA" option | No JSON editing needed |

Release steps 1 to 3 together. Without the migration, WHM totals would stop being calculated.

## Tests to include

- WHM reports give the same `pga` and `salvations` totals as before.
- Totals still work when `functionName` is empty or changed.
- A value sent by the client cannot override a calculated total.
- Each invalid `sumOf` case is rejected.
- The dashboard combines old and new reports, reads `totalAttendance` when mapped, ignores the monthly report, and never reads another tenant's data.

## Not covered

- **FOB and region:** these are also filled in only for `whmSundayService`. They need their own setting, such as "fill from parent group category".
- **Other formulas:** `sumOf` only adds. Subtraction, averages and weighting can wait until a tenant needs them.
- **Submissions with no reporting period:** some older ones cannot appear on the trend until their dates are filled in.
- **Double counting:** if a location submits both the old and new report for the same week, both are counted.
