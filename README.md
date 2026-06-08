# Encore — Collaborative Event Playlist (Netlify-ready)

Guests bid tokens and vote to shape a live event queue. Songs rank by a blend of
money contributed and number of votes. Most of every contribution is allocated to
the couple / organizer.

This is a **working prototype**: contributions are demo tokens (no real charges) and
the song list is a built-in catalog (not live Spotify). The collaborative queue is
real — everyone on the same event code shares one live queue.

## Stack
- **Frontend:** Vite + React (single component, `src/App.jsx`)
- **Backend:** one Netlify Function (`netlify/functions/event.mjs`) backed by
  **Netlify Blobs** — the shared event document (songs, bids, votes) lives here.
- **Per-person data** (identity + token wallet) lives in the browser via `localStorage`.

No external database or third-party account needed. Blobs is built into Netlify.

## Run locally
```bash
npm install
npm run dev          # frontend only (the /api/event function won't run)
# OR, to run the function too (recommended):
npm install -g netlify-cli
netlify dev          # serves the app AND the function at /api/event
```

## Deploy to Netlify
**Option A — from Git (recommended)**
1. Push this folder to a GitHub/GitLab repo.
2. Netlify → *Add new site* → *Import an existing project* → pick the repo.
3. Build settings are auto-detected from `netlify.toml`
   (build: `npm run build`, publish: `dist`). Click **Deploy**.
4. Done. Netlify Blobs is enabled automatically — no env vars required.

**Option B — drag & drop**
1. `npm install && npm run build`
2. Use `netlify deploy` (CLI) so the function ships too. (A raw drag-drop of `dist`
   uploads only the static site, not the function.)

## How it works
- **Vote** = free, one per person per song (the democratic signal).
- **Boost** = spend tokens (the money signal). A configurable % goes to the couple.
- **Score** = `moneyWeight × normalizedTokens + (1−moneyWeight) × normalizedVotes`,
  re-ranked live. The organizer tunes the money-vs-votes mix, proceeds %, and token value
  in Settings (gear icon, organizer only).

## Concurrency (robust by design)
Boosts and votes are written as independent records, never as edits to one shared
document, so simultaneous contributions can't overwrite each other:
- **Boost** → a unique append-only key `evt:CODE:boost:<songId>:<amount>:<uuid>`.
  Two people boosting the same song at the same instant create two records; both
  count. The amount lives in the key, so totals are summed from a key listing
  (no per-record fetch) and reads stay cheap as bids pile up.
- **Vote** → one key per person per song `evt:CODE:vote:<songId>:<pid>`. Different
  people never collide; the same person toggling is idempotent.
- **Settings** are organizer-only — the only single-writer document.

The server aggregates these into one ranked event doc on read, so the client still
receives the same clean JSON. For very large / high-frequency events move to Postgres
(e.g. Supabase) for atomic `UPDATE ... SET tokens = tokens + n`, a unique vote
constraint, and realtime subscriptions instead of the 4s polling.

## What's NOT real yet (and where to wire it in)
1. **Live Spotify** — replace the `CATALOG` array + search in `src/App.jsx` with calls to
   the Spotify Web API. Needs: a registered Spotify app, OAuth (Authorization Code + PKCE),
   and the host's Premium account for playback. Put the token exchange in a Netlify Function
   so the client secret never reaches the browser.
2. **Real payments** — replace the demo wallet top-ups with Stripe Checkout (a Netlify
   Function creates the session; a webhook credits tokens on success). Add payout to the
   couple via Stripe Connect or manual transfer, and review tax/regulatory rules — this is
   effectively fundraising/tipping.
3. **Concurrency** — the function uses last-write-wins. For a busy event, move boosts/votes
   to atomic per-action writes or a real DB (Supabase/Postgres) and add realtime instead of
   the 4s polling.

## Project layout
```
index.html
vite.config.js
netlify.toml
package.json
src/
  main.jsx
  App.jsx              # the whole UI + client logic
netlify/functions/
  event.mjs            # GET/POST shared event doc via Netlify Blobs
```
