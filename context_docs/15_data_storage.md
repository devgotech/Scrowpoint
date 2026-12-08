# 15 · Data storage (M9)

How the core backend keeps its data, what protects it, and how to put a section back.

## How it works

- All application data lives in the server's memory, split into **sections** (`auth`, `orders`, `payments`, `kyc`, …).
- Each section is saved as one JSONB row in `application_service_state` (Neon). A save writes only the sections that changed.
- Saves happen after every request that changed something, after each background sweep (escrow timer, money, rewards, Smile ID), and once more when the server shuts down.
- A request that can't be saved answers **500** and is not reported as done.
- At start-up the server loads every section from the table.

## What protects it

### One server saves at a time

Render's deploys start the new server while the old one is still answering. Without a guard, both would save, and the old one could overwrite newer data (its final save at shutdown, for example).

- `application_writer` holds a **generation** number. A starting server takes the next number **before** it loads (`ClaimWriter`). That waits for any save in progress, so everything the old server saved is in what the new one loads.
- Every save checks, in the same transaction, that the server still holds the current number. A save from an older server is refused (`ErrWriterReplaced`).
- An older server that is refused stops its background jobs (no more payouts or refunds), answers **503 "the server is being updated"** with `Retry-After: 5` to everything except the health check, and waits for Render to stop it.
- Expect a few seconds of 503s for changes during each deploy: from the moment the new server starts until Render sends it traffic. Reading pages keeps working on the old server until its first refused save.

### Money is saved before it's sent

- A refund or payout is marked as being sent and **saved before** the Paystack call. If the save fails, nothing is sent and it's tried again on the next sweep.
- So a restart can't send the same money twice: after a restart the server sees "sent, waiting for Paystack" and asks Paystack instead of sending again.
- Payouts use the reference `SP-PO-<order>-<attempt>`; refunds now use `SP-RF-<refund>-<attempt>`. Paystack refuses a second transfer or refund with the same reference (refunds answer 409), and the server then looks the refund up by its reference (`GET /refund?reference=`).

### Earlier copies, kept 7 days

- `application_service_state_history` keeps a copy of a section when it is saved, **at most one an hour per section**. That's 24 copies a day per changed section, not one per request, to keep storage small.
- Copies older than **7 days** are deleted (checked at most once an hour).
- This is on top of Neon's own point-in-time restore for the whole database.

### `/health` reports saving

`GET /health` always answers **200** (a failing health check makes Render restart the server, losing anything not yet saved). Its `persistence` field says how saving is going:

```json
"persistence": {
  "lastSavedAt": "2026-12-08T08:54:29Z",
  "failing": false,
  "failingSince": null,
  "replaced": false
}
```

- `lastSavedAt`: the last time memory and the database matched after a save.
- `failing` / `failingSince`: saves are failing, since when. Requests that change something answer 500 meanwhile; fix the database connection.
- `replaced`: a newer server has taken over; this one is being shut down.

Health checks never save, so they still answer while saving fails.

## Putting a section back

Do this only with the server **stopped** (suspend the Render service), or the running server will overwrite it from memory at its next save.

1. Find the copy you want:

   ```sql
   SELECT id, saved_at, pg_size_pretty(pg_column_size(payload)::bigint) AS size
   FROM application_service_state_history
   WHERE service_name = 'orders'
   ORDER BY saved_at DESC;
   ```

2. Put it back:

   ```sql
   UPDATE application_service_state AS s
   SET payload = h.payload, updated_at = NOW()
   FROM application_service_state_history AS h
   WHERE h.id = <id from step 1> AND s.service_name = h.service_name;
   ```

3. Resume the service. It loads the restored section at start-up.

Sections depend on each other (an order's payment sits in `payments`, its user in `auth`). Restoring one section to an older time can leave it pointing at records the others changed since. For more than one section, or a whole-database problem, use Neon's point-in-time restore to a branch instead and compare.
