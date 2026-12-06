# Finance Settings — Frontend Implementation Guide

This document describes what the frontend needs to build to allow finance staff
to configure tithe distribution groups, and how the settings API works.

---

## Background

Tithe income (10/30/30/30 split) is distributed to four groups per transaction:
Ministries (10%), Operations (30%), Welfare (30%), and Location (30%). The
Location is derived from the matched transaction automatically. The other three
are tenant-wide settings that must be configured by an admin before distribution
batches can run.

Until these are set, any attempt to calculate distributions for tithe
transactions will return a `400 Bad Request` with a clear message naming the
missing buckets.

---

## API endpoints

### List settings

```
GET /api/settings?module=finance
Authorization: Bearer <token>
```

Returns all settings for the current tenant filtered to the `finance` module.

**Response:**
```json
[
  {
    "id": 1,
    "name": "finance.tithe.ministries_group_id",
    "value": "42",
    "description": "Group that receives the 10% Ministries tithe allocation",
    "module": "finance",
    "createdAt": "2026-12-06T10:00:00.000Z",
    "updatedAt": "2026-12-06T10:00:00.000Z"
  }
]
```

An empty array means no settings have been configured yet — treat all three
tithe buckets as unconfigured.

### Set a setting

```
PUT /api/settings/:name
Authorization: Bearer <token>
Content-Type: application/json

{ "value": "42" }
```

The `:name` is the full dot-namespaced key (e.g.
`finance.tithe.ministries_group_id`). Creates or updates. The description and
module are automatically populated from server-side defaults for known keys —
the frontend does not need to send them.

**Response:** the saved setting row (same shape as the list item above).

### Delete a setting

```
DELETE /api/settings/:name
Authorization: Bearer <token>
```

Removes the setting. After deletion the feature gate kicks in again on the next
distribution run.

---

## Keys to configure

| Key | Label | Tithe share |
|-----|-------|------------|
| `finance.tithe.ministries_group_id` | Ministries | 10% |
| `finance.tithe.operations_group_id` | Operations | 30% |
| `finance.tithe.welfare_group_id` | Welfare | 30% |

The value for each is a **group ID** (integer, stored as a string). The group
must exist in the tenant's group tree and should be a `structure`-purpose group
(an organisational container, not a fellowship or location).

---

## Suggested UI flow

**Where:** Finance → Settings (a new tab or card alongside the QuickBooks
connection panel).

**On load:**
1. `GET /api/groups` (or the groups search endpoint) to populate group picker
   dropdowns — filter to `structure`-purpose groups for a cleaner list.
2. `GET /api/settings?module=finance` to load current values and pre-select
   the saved group in each picker.

**On save:**
- For each of the three pickers, if the user selected a group, call
  `PUT /api/settings/finance.tithe.ministries_group_id` (etc.) with
  `{ "value": "<groupId>" }`.
- Show a success toast per save, or batch them and show one toast when all
  three complete.

**Validation / preflight gate:**
- The distribution batch screen's preflight call (`GET /api/accounting/preflight`)
  already returns errors if any bucket is unconfigured. Surface those errors
  prominently — a banner above the "Run Batch" button is appropriate.
- Optionally, also show an inline warning on the Settings page itself if any
  of the three keys are missing from the `GET /api/settings?module=finance`
  response.

---

## Permissions

- `FINANCE_VIEW` — required to read settings (`GET /api/settings`)
- `FINANCE_EDIT` — required to write or delete settings (`PUT`, `DELETE`)

The frontend should hide the Settings tab / save buttons from users without
`FINANCE_EDIT`.
