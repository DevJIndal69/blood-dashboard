# Blood Donation Dashboard

Dashboard for a blood-donation drive. Reads members from a **read-only**
`bloodcamp` MongoDB (populated by the camp registration website); writes
donation events to its own `blooddashboard` DB.

## Rules
- Male donors → eligible again 3 months after last donation.
- Female donors → eligible again 6 months after last donation.
- Never donated → eligible now.
- Edit or delete any historical donation entry (typos happen).

## Run

    cp .env.example .env       # fill in MONGODB_URI, ADMIN_PASS, SESSION_SECRET
    npm install
    npm run seed               # optional: populate the bloodcamp DB with fake members
    npm start                  # -> http://localhost:3000

Log in with the `ADMIN_USER` / `ADMIN_PASS` from `.env`.

## Pages
- **Dashboard** — this year’s monthly bar chart, totals, eligible-today count.
- **Members** — full list with filter (eligible / cooling-off), search, and a "Mark donated" button.
- **Member detail** (click a name) — full donation history; each row is editable and deletable.
- **History** — per-year totals and drill-down monthly charts for previous years.

## Data model
The dashboard never writes to `bloodcamp`. Its own DB has one collection:

    blooddashboard.donations = {
      _id, memberId (ObjectId ref -> bloodcamp.members._id),
      donatedAt (Date), notes (string), createdAt, updatedAt
    }

Member fields consumed from `bloodcamp.members`: `name`, `gender` (`male|female`),
`dateOfBirth` (Date), `bloodGroup`, `phone`, `address`.

## Test
    node test.js               # eligibility math self-check

## Files
- `server.js` — Express app: 2 Mongo connections, auth, all API routes, eligibility.
- `public/index.html` — the entire UI (vanilla JS + Chart.js CDN).
- `scripts/seed.js` — dev-only seeder for the camp DB.
- `test.js` — offline self-check for eligibility rules.
