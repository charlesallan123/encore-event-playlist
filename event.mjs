import { getStore } from "@netlify/blobs";

/* =========================================================================
   Robust event backend (Netlify Blobs, concurrency-safe on the hot paths).

   Key layout per event CODE:
     evt:CODE:meta                         -> { code, settings, organizerId }
     evt:CODE:participant:<pid>            -> { name }
     evt:CODE:song:<songId>                -> { id, title, artist, addedBy }
     evt:CODE:boost:<songId>:<amt>:<uuid>  -> "" (append-only, never overwritten)
     evt:CODE:vote:<songId>:<pid>          -> "" (one key per person per song)

   Why this is robust:
     - Each boost is a UNIQUE key, so two simultaneous boosts can't clobber
       each other (the old design rewrote one shared doc -> lost writes).
     - Each vote is keyed by (song, person); different people never collide,
       and the same person toggling is idempotent on their own key.
     - The amount is encoded IN the boost key, so summing the queue only needs
       a key listing (no per-record fetch) -> reads stay cheap as bids grow.
   ========================================================================= */

const store = () => getStore("encore-events");
const safe = (s) => String(s).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
const safeId = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, "");

async function listKeys(st, prefix) {
  const out = [];
  let cursor;
  do {
    const res = await st.list({ prefix, cursor });
    for (const b of res.blobs) out.push(b.key);
    cursor = res.cursor;
  } while (cursor);
  return out;
}

// Assemble the ranked event document the client expects.
async function assemble(code) {
  const st = store();
  const base = `evt:${code}:`;
  const meta = await st.get(`${base}meta`, { type: "json" });
  if (!meta) return null;

  // songs
  const songKeys = await listKeys(st, `${base}song:`);
  const songs = {};
  for (const k of songKeys) {
    const s = await st.get(k, { type: "json" });
    if (s) songs[s.id] = { id: s.id, title: s.title, artist: s.artist, addedBy: s.addedBy, tokens: 0, voters: [] };
  }

  // boosts: parse "<songId>:<amount>:<uuid>" from the key — no fetch needed
  for (const k of await listKeys(st, `${base}boost:`)) {
    const rest = k.slice(`${base}boost:`.length).split(":");
    const songId = rest[0], amt = parseInt(rest[1], 10);
    if (songs[songId] && Number.isFinite(amt)) songs[songId].tokens += amt;
  }

  // votes: "<songId>:<pid>"
  for (const k of await listKeys(st, `${base}vote:`)) {
    const rest = k.slice(`${base}vote:`.length).split(":");
    const songId = rest[0], pid = rest.slice(1).join(":");
    if (songs[songId]) songs[songId].voters.push(pid);
  }

  // participants
  const participants = {};
  for (const k of await listKeys(st, `${base}participant:`)) {
    const p = await st.get(k, { type: "json" });
    const pid = k.slice(`${base}participant:`.length);
    if (p) participants[pid] = { name: p.name };
  }

  return {
    code: meta.code,
    settings: meta.settings,
    organizerId: meta.organizerId,
    songs: Object.values(songs),
    participants,
  };
}

const DEFAULT_SETTINGS = {
  eventName: "Sarah & James · Wedding",
  proceedsPct: 0.85,
  moneyWeight: 0.7,
  tokenValue: 0.5,
  startingBalance: 100,
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export default async (req) => {
  const st = store();

  // ---- READ ----
  if (req.method === "GET") {
    const code = safe(new URL(req.url).searchParams.get("code") || "");
    if (!code) return json({ error: "missing code" }, 400);
    const doc = await assemble(code);
    return json(doc ?? { notFound: true });
  }

  // ---- ACTIONS ----
  if (req.method === "POST") {
    let body;
    try { body = await req.json(); } catch { return json({ error: "bad json" }, 400); }
    const { action } = body || {};
    const code = safe(body.code || "");
    if (!code || !action) return json({ error: "missing code or action" }, 400);
    const base = `evt:${code}:`;
    const metaKey = `${base}meta`;

    if (action === "join") {
      let meta = await st.get(metaKey, { type: "json" });
      let created = false;
      if (!meta) {
        if (!body.creating) return json({ notFound: true });
        meta = { code, settings: { ...DEFAULT_SETTINGS }, organizerId: body.asOrganizer ? body.me : null };
        await st.setJSON(metaKey, meta);
        created = true;
      } else if (body.asOrganizer && !meta.organizerId) {
        meta.organizerId = body.me;
        await st.setJSON(metaKey, meta);
      }
      if (body.me) await st.setJSON(`${base}participant:${safeId(body.me)}`, { name: body.name || "Guest" });
      const doc = await assemble(code);
      return json({ ...doc, created });
    }

    if (action === "addSong") {
      const s = body.song || {};
      const id = safeId(s.id);
      if (!id) return json({ error: "bad song" }, 400);
      await st.setJSON(`${base}song:${id}`, {
        id, title: s.title, artist: s.artist, addedBy: body.name || "Guest",
      });
      return json(await assemble(code));
    }

    if (action === "boost") {
      const songId = safeId(body.songId);
      const amount = parseInt(body.amount, 10);
      if (!songId || !Number.isFinite(amount) || amount <= 0) return json({ error: "bad boost" }, 400);
      // unique, append-only -> concurrent boosts never collide
      const uuid = (globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2));
      await st.set(`${base}boost:${songId}:${amount}:${uuid}`, "");
      return json(await assemble(code));
    }

    if (action === "vote") {
      const songId = safeId(body.songId);
      const pid = safeId(body.me);
      if (!songId || !pid) return json({ error: "bad vote" }, 400);
      const key = `${base}vote:${songId}:${pid}`;
      const existing = await st.get(key);
      if (existing !== null && existing !== undefined) await st.delete(key);
      else await st.set(key, "");
      return json(await assemble(code));
    }

    if (action === "settings") {
      const meta = await st.get(metaKey, { type: "json" });
      if (!meta) return json({ notFound: true });
      // organizer-only
      if (meta.organizerId && meta.organizerId !== body.me) return json({ error: "forbidden" }, 403);
      meta.settings = { ...meta.settings, ...(body.patch || {}) };
      await st.setJSON(metaKey, meta);
      return json(await assemble(code));
    }

    return json({ error: "unknown action" }, 400);
  }

  return json({ error: "method not allowed" }, 405);
};

export const config = { path: "/api/event" };
