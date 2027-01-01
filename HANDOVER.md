# Handover: own bank sync to replace Bilance

For a Claude Code session running on Jamel's own machine (WSL on Windows).
Jamel describes himself as new to bash: give one short command block at a time and explain errors plainly.
He often reads on a phone, so keep replies short.

## Goal
Sync SEB transactions through Enable Banking into a local database, and expose them as an MCP
connector so the existing claude.ai dashboard can read them instead of the paid Bilance app.
Later: a mobile app (see "Mobile app" below; nothing started).

## Rules
- Never print, read into chat or commit the private key, `.env` or `data/`. Don't run `cat .env`.
- Never expose the server without the Cloudflare Access check. It listens on 127.0.0.1 only.
- The bank integration is read-only. Do not add payment initiation.
- Follow CLAUDE.md (conventional commits, feature branches, tests).

## State
Branch `claude/bank-sync` (also contains the fixes from `claude/fix-import-and-build`). Not merged to main.
Tests and build passed on made-up data. **Nothing has run against real SEB, Enable Banking or Cloudflare.**

| File | What it does |
|---|---|
| `server/bank/start.ts` | Entry point (`npm run bank:start`): prints the BankID link or syncs, then every 6 h |
| `server/bank/client.ts` | RS256 JWT and API calls |
| `server/bank/sync.ts` | Consent, transactions (paged, booked only), balances |
| `server/bank/store.ts` | SQLite `data/bank.db`: transactions, state, category rules |
| `server/bank/report.ts` | Categories, own-transfer detection, monthly payments, salary periods, CSV |
| `server/bank/app.ts` | `/callback`, `/privacy`, `/terms`, `/mcp` |
| `server/bank/access.ts` | Verifies the Cloudflare Access token |
| `scripts/setup.sh` | Installs, copies the key to `~/.secrets/eb.pem`, writes `.env` |

MCP tools: `query_transactions`, `get_recurring_payments`, `get_balances`, `get_periods`,
`set_category`, `set_budget`, `sync_bank`.

## Already done by Jamel
- Enable Banking production application created (id `cd5ab29d-1725-4771-9a73-9667267cf21a`) and SEB account linked in their portal.
- Cloudflare tunnel and domain `otel-motel.com` exist.
- **Ask him** whether the Access application and tunnel route below are already set up.

## To do, in order
1. **Cloudflare** (dashboard)
   - Self-hosted Access application for `money.otel-motel.com`, policy allowing only his email.
   - Advanced settings: turn on Managed OAuth, allowed redirect URI `https://claude.ai/api/mcp/auth_callback`.
   - Note the AUD tag and team domain.
   - Tunnel route `money.otel-motel.com` -> `http://localhost:3002`. cloudflared must run on the same machine as the app.
2. **Setup** (Node 22 or newer)
   - `bash scripts/setup.sh /path/to/<application-id>.pem`
   - Put `CF_TEAM_DOMAIN` (like `name.cloudflareaccess.com`) and `CF_AUD` in `.env`.
   - The redirect URL `https://money.otel-motel.com/callback` must match the one registered in Enable Banking.
3. **Connect**: `npm run bank:start`, open the printed link within 15 minutes, sign in with BankID.
4. **Check the real data** and fix what differs (see below).
5. **Connector**: add `https://money.otel-motel.com/mcp` as a custom connector in claude.ai.
6. **Back in the claude.ai budgeting chat**: switch the dashboard from Bilance, set budgets, copy categories.
7. **Make it permanent**: run it as a service so it survives reboots (WSL may need systemd enabled), and back up `data/bank.db`.

## Assumptions to verify on the first sync
- The bank is listed as `SEB` for country `SE`.
- Salary is recognised only if payee or description contains `Lön` and the amount is over 20,000
  (`SALARY` in `report.ts`). Salary periods depend on this.
- `entry_reference` stays the same between syncs and consents. If not, rows will duplicate.
- `identification_hash` is returned, so an account keeps its identity after re-consent.
- Which balance types SEB returns (`ITAV`, `CLAV`, `ITBD`, `CLBD` are preferred).
- Payee text is usable: card payments may carry dates or codes that need cleaning.
- How far back SEB goes. The first sync asks for 90 days, later ones for 30.
- Cloudflare Managed OAuth works with the claude.ai connector.

## Known gaps
- Categories: only a few common shops by default. Everything else is `c10` until a rule is set.
- Own transfers are detected only when both accounts are linked (same amount, within 3 days).
- Monthly payments need at least two charges 25 to 36 days apart.
- Pending transactions are not fetched.
- Consent lasts at most 180 days. A new link is printed in the terminal; nothing notifies him.
- The React app does not read `data/bank.db`. Its own server (`server/index.ts`) has no login
  and open CORS: never put it behind the tunnel.
- `server/index.js` and `server/package.json` look like stale leftovers.

## Categories from Bilance
Jamel has `bilance-categories.json` (payee to category, from a 24 Dec export). It is personal data:
put it in `data/` (gitignored), never commit it. Then run
`npx tsx scripts/import-rules.ts data/bilance-categories.json`.
Rules match text in the bank's payee or description, which may be spelled differently from Bilance,
so check what is still `c10` after the first sync. Go through the `review` list with him.

## Mobile app (proposal, not yet agreed or built)
Confirm scope with Jamel before writing code.

**Architecture**
- One backend: the existing server and `data/bank.db` stay the only source of truth. Bank keys never reach the phone.
- Add a small JSON API beside `/mcp`, reusing `report.ts`, so app and dashboard show the same numbers.
- Put it behind Cloudflare Access on the same hostname. How the app signs in (Access login in a browser
  flow, then sending the token) must be designed and checked first.
- App: React Native with Expo (one codebase for Android and iPhone). Keeping it installed on an iPhone
  likely needs a paid Apple developer account (about 99 USD a year); a web app added to the home screen is the free first step.
- The app caches the last data for offline reading.

**Features, in suggested order**
1. Overview per salary period: income, spent, saved, left; balances.
2. Transactions: list, search, change category, remember it for the payee, exclude one-offs.
3. Categorisation: names for categories, custom categories (Wife, Debt repayment, Xmas gifts),
   an "uncategorised" queue. Today the server only has ids and rules.
4. Budgets per salary period: set, progress, over-budget warning.
5. Subscriptions: detected list, next date, mark as cancelled.
6. Savings: amount per period, goals (goals need new tables).
7. Bills to come, such as Klarna, entered by hand: due date, paid or not.
8. Notifications: consent about to expire, over budget, bill due.

## The dashboard
claude.ai artifact "Jamel spending dashboard" (`d0a1ece5-411e-4fd0-83f2-5efe1e48204f`).
It calls `query_transactions` and `get_recurring_payments` on the connector named "Bilanceapp MCP".
The new connector returns the same shape and category ids, so switching mostly means changing the
connector name. It also holds Bilance transaction ids for two one-off exclusions and custom
category ids; those need matching `set_category` rules (`c11` leaves a transaction out).
Budgets are defined in the dashboard and in Bilance.

Keep Bilance until the numbers match.
