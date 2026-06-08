import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Music, Coins, Heart, Crown, Plus, Search, Settings, X, Check,
  TrendingUp, Sparkles, Users, PartyPopper, ChevronRight, RefreshCw
} from "lucide-react";

/* =========================================================================
   STORAGE LAYER
   - SHARED state -> Netlify Function backed by Netlify Blobs. Robust design:
     every boost is its own immutable record and every vote is a per-person
     key, so concurrent contributions NEVER overwrite each other. The server
     aggregates them on read and returns one assembled event document, so the
     UI consumes the same shape as before.
   - PRIVATE identity + wallet -> browser localStorage.
   ========================================================================= */
const api = {
  // read the assembled, ranked event document
  async getEvent(code, me) {
    try {
      const r = await fetch(
        `/api/event?code=${encodeURIComponent(code)}&me=${encodeURIComponent(me || "")}`
      );
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; }
  },
  // perform an atomic action; returns the freshly assembled document
  async call(action, payload) {
    try {
      const r = await fetch("/api/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...payload }),
      });
      if (!r.ok) return null;
      return await r.json();
    } catch { return null; }
  },
};

const local = {
  get(key) {
    try { const v = localStorage.getItem(key); return v == null ? null : JSON.parse(v); }
    catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  },
};

const uid = () =>
  (crypto?.randomUUID?.() || "p_" + Math.random().toString(36).slice(2, 11));

/* =========================================================================
   DEMO SONG CATALOG — replace with live Spotify search (see README).
   ========================================================================= */
const CATALOG = [
  { id: "s1", title: "September", artist: "Earth, Wind & Fire" },
  { id: "s2", title: "I Wanna Dance with Somebody", artist: "Whitney Houston" },
  { id: "s3", title: "Uptown Funk", artist: "Mark Ronson ft. Bruno Mars" },
  { id: "s4", title: "Dancing Queen", artist: "ABBA" },
  { id: "s5", title: "Mr. Brightside", artist: "The Killers" },
  { id: "s6", title: "I Wanna Be Yours", artist: "Arctic Monkeys" },
  { id: "s7", title: "At Last", artist: "Etta James" },
  { id: "s8", title: "Don't Stop Me Now", artist: "Queen" },
  { id: "s9", title: "Sweet Caroline", artist: "Neil Diamond" },
  { id: "s10", title: "Levitating", artist: "Dua Lipa" },
  { id: "s11", title: "Perfect", artist: "Ed Sheeran" },
  { id: "s12", title: "Marry You", artist: "Bruno Mars" },
  { id: "s13", title: "Shut Up and Dance", artist: "WALK THE MOON" },
  { id: "s14", title: "Crazy in Love", artist: "Beyoncé" },
  { id: "s15", title: "Can't Stop the Feeling!", artist: "Justin Timberlake" },
  { id: "s16", title: "Valerie", artist: "Mark Ronson ft. Amy Winehouse" },
  { id: "s17", title: "Wonderwall", artist: "Oasis" },
  { id: "s18", title: "Tiny Dancer", artist: "Elton John" },
  { id: "s19", title: "Superstition", artist: "Stevie Wonder" },
  { id: "s20", title: "Thinking Out Loud", artist: "Ed Sheeran" },
  { id: "s21", title: "Mambo No. 5", artist: "Lou Bega" },
  { id: "s22", title: "Cha Cha Slide", artist: "DJ Casper" },
  { id: "s23", title: "Love On Top", artist: "Beyoncé" },
  { id: "s24", title: "I Gotta Feeling", artist: "Black Eyed Peas" },
];

function art(seed) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360;
  return `linear-gradient(135deg, hsl(${h} 45% 30%), hsl(${(h + 50) % 360} 55% 22%))`;
}

const DEFAULT_SETTINGS = {
  eventName: "Sarah & James · Wedding",
  proceedsPct: 0.85,
  moneyWeight: 0.7,
  tokenValue: 0.5,
  startingBalance: 100,
};

function rankSongs(songs, moneyWeight) {
  const voteWeight = 1 - moneyWeight;
  const maxTok = Math.max(1, ...songs.map((s) => s.tokens));
  const maxVot = Math.max(1, ...songs.map((s) => s.voters.length));
  return [...songs]
    .map((s) => {
      const nTok = s.tokens / maxTok;
      const nVot = s.voters.length / maxVot;
      const score = Math.round((moneyWeight * nTok + voteWeight * nVot) * 100);
      return { ...s, score };
    })
    .sort(
      (a, b) =>
        b.score - a.score || b.tokens - a.tokens || b.voters.length - a.voters.length
    );
}

const fmt = (n) => "$" + n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/* ========================================================================= */
export default function EncoreApp() {
  const [me, setMe] = useState(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [isOrganizer, setIsOrganizer] = useState(false);

  const [joined, setJoined] = useState(false);
  const [evt, setEvt] = useState(null);
  const [balance, setBalance] = useState(0);
  const [loading, setLoading] = useState(false);
  const [gateError, setGateError] = useState("");

  const [query, setQuery] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [showWallet, setShowWallet] = useState(false);
  const [toast, setToast] = useState(null);
  const [boostFor, setBoostFor] = useState(null);

  const pollRef = useRef(null);

  useEffect(() => {
    let pid = local.get("myParticipantId");
    if (!pid) { pid = uid(); local.set("myParticipantId", pid); }
    setMe(pid);
    const savedName = local.get("myName");
    if (savedName) setName(savedName);
  }, []);

  const flash = (msg) => { setToast(msg); setTimeout(() => setToast(null), 2200); };
  const norm = (c) => c.trim().toUpperCase();
  const walletKey = (c) => `wallet:${norm(c)}`;

  const refresh = useCallback(async (c) => {
    const doc = await api.getEvent(c.trim().toUpperCase(), me);
    if (doc && doc.code) setEvt(doc);
  }, [me]);

  const join = async (creating) => {
    setGateError("");
    if (!name.trim()) return setGateError("Add your name so contributions can be credited.");
    if (!code.trim()) return setGateError("Enter an event code (or make one up to create an event).");
    setLoading(true);
    local.set("myName", name.trim());

    const res = await api.call("join", {
      code: norm(code), me, name: name.trim(),
      creating, asOrganizer: isOrganizer,
    });

    if (!res || res.error) {
      setLoading(false);
      return setGateError("Couldn't reach the event service. Please try again.");
    }
    if (res.notFound) {
      setLoading(false);
      return setGateError("No event with that code yet. Tap \u201CCreate event\u201D to start it.");
    }

    let w = local.get(walletKey(code));
    if (w === null) { w = res.settings.startingBalance; local.set(walletKey(code), w); }
    setBalance(Number(w));

    setEvt(res);
    setJoined(true);
    setLoading(false);
    flash(res.created ? "Event created \uD83C\uDF89" : "Joined the event \uD83C\uDF89");
  };

  useEffect(() => {
    if (!joined) return;
    pollRef.current = setInterval(() => refresh(code), 4000);
    return () => clearInterval(pollRef.current);
  }, [joined, code, refresh]);

  const setBalancePersist = (v) => { setBalance(v); local.set(walletKey(code), v); };
  const applyDoc = (doc) => { if (doc && doc.code) setEvt(doc); };

  const addSong = async (track) => {
    if (evt.songs.some((s) => s.id === track.id)) return flash("Already on the list");
    applyDoc(await api.call("addSong", { code: norm(code), me, name: name.trim(), song: track }));
    setQuery("");
    flash(`Added \u201C${track.title}\u201D`);
  };

  const toggleVote = async (songId) => {
    applyDoc(await api.call("vote", { code: norm(code), me, songId }));
  };

  const boost = async (songId, amount) => {
    if (amount <= 0) return;
    if (amount > balance) return flash("Not enough tokens — top up your wallet");
    const prev = balance;
    setBalancePersist(balance - amount);          // optimistic
    const doc = await api.call("boost", { code: norm(code), me, songId, amount });
    if (doc && doc.code) setEvt(doc);
    else { setBalancePersist(prev); flash("Boost failed — tokens refunded"); }
    setBoostFor(null);
    if (doc && doc.code) flash(`Boosted with ${amount} tokens \uD83D\uDE80`);
  };

  const buyTokens = (amount) => { setBalancePersist(balance + amount); flash(`Added ${amount} tokens`); };
  const saveSettings = async (patch) =>
    applyDoc(await api.call("settings", { code: norm(code), me, patch }));

  const settings = evt?.settings || DEFAULT_SETTINGS;
  const ranked = evt ? rankSongs(evt.songs, settings.moneyWeight) : [];
  const totalTokens = evt ? evt.songs.reduce((a, s) => a + s.tokens, 0) : 0;
  const totalRaised = totalTokens * settings.tokenValue;
  const coupleShare = totalRaised * settings.proceedsPct;
  const platformShare = totalRaised - coupleShare;
  const participantCount = evt ? Object.keys(evt.participants).length : 0;
  const amOrganizer = evt && evt.organizerId === me;

  const filtered = CATALOG.filter((t) => {
    if (!query.trim()) return false;
    const q = query.toLowerCase();
    return t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q);
  }).slice(0, 6);

  return (
    <div style={S.root}>
      <Style />
      {toast && <div style={S.toast} className="enc-toast">{toast}</div>}

      {!joined ? (
        <Gate {...{ name, setName, code, setCode, isOrganizer, setIsOrganizer, join, loading, gateError }} />
      ) : (
        <div style={S.shell}>
          <header style={S.header}>
            <div>
              <div style={S.kicker}><Sparkles size={12} /> ENCORE · LIVE EVENT QUEUE</div>
              <h1 style={S.eventName}>{settings.eventName}</h1>
              <div style={S.subline}>
                <span style={S.pill}><Users size={12} /> {participantCount} guests</span>
                <span style={S.pill}>Code: {evt.code}</span>
                {amOrganizer && <span style={{ ...S.pill, ...S.organizerPill }}><Crown size={12} /> Organizer</span>}
              </div>
            </div>
            <div style={S.headBtns}>
              <button style={S.iconBtn} onClick={() => refresh(code)} title="Refresh"><RefreshCw size={16} /></button>
              <button style={S.walletBtn} onClick={() => setShowWallet(true)}>
                <Coins size={15} /> {balance} <span style={S.walletSub}>tokens</span>
              </button>
              {amOrganizer && <button style={S.iconBtn} onClick={() => setShowSettings(true)} title="Settings"><Settings size={16} /></button>}
            </div>
          </header>

          <div style={S.proceeds}>
            <div style={S.proceedsMain}>
              <div style={S.proceedsLabel}><Heart size={13} /> Raised for the couple</div>
              <div style={S.proceedsBig}>{fmt(coupleShare)}</div>
              <div style={S.proceedsNote}>
                {Math.round(settings.proceedsPct * 100)}% of every contribution · {totalTokens} tokens pledged
              </div>
            </div>
            <div style={S.proceedsSplit}>
              <SplitRow label="To couple / organizer" val={fmt(coupleShare)} pct={settings.proceedsPct} accent="var(--gold)" />
              <SplitRow label="Platform & processing" val={fmt(platformShare)} pct={1 - settings.proceedsPct} accent="var(--muted)" />
              <div style={S.proceedsTotal}>Total pool · {fmt(totalRaised)}</div>
            </div>
          </div>

          <div style={S.searchWrap}>
            <div style={S.searchBar}>
              <Search size={16} style={{ color: "var(--muted)" }} />
              <input style={S.searchInput} placeholder="Request a song\u2026  (demo catalog)"
                value={query} onChange={(e) => setQuery(e.target.value)} />
              {query && <button style={S.clearBtn} onClick={() => setQuery("")}><X size={14} /></button>}
            </div>
            {filtered.length > 0 && (
              <div style={S.results}>
                {filtered.map((t) => (
                  <button key={t.id} style={S.resultRow} onClick={() => addSong(t)}>
                    <span style={{ ...S.thumbSm, background: art(t.title) }}><Music size={13} /></span>
                    <span style={{ flex: 1, textAlign: "left" }}>
                      <span style={S.resTitle}>{t.title}</span>
                      <span style={S.resArtist}>{t.artist}</span>
                    </span>
                    <Plus size={16} style={{ color: "var(--gold)" }} />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div style={S.listHead}>
            <span><TrendingUp size={14} /> The Queue</span>
            <span style={S.listHeadHint}>
              Ranked by {Math.round(settings.moneyWeight * 100)}% money / {Math.round((1 - settings.moneyWeight) * 100)}% votes
            </span>
          </div>

          {ranked.length === 0 ? (
            <div style={S.empty}>
              <PartyPopper size={28} style={{ color: "var(--gold)", opacity: .7 }} />
              <p>No songs yet. Search above to add the first request.</p>
            </div>
          ) : (
            <div style={S.list}>
              {ranked.map((s, i) => {
                const voted = s.voters.includes(me);
                return (
                  <div key={s.id} style={{ ...S.card, ...(i === 0 ? S.cardTop : {}) }}>
                    <div style={S.rank}>{i + 1}</div>
                    <div style={{ ...S.thumb, background: art(s.title) }}>
                      <Music size={18} />
                      {i === 0 && <span style={S.crown}><Crown size={12} /></span>}
                    </div>
                    <div style={S.cardMid}>
                      <div style={S.songTitle}>{s.title}</div>
                      <div style={S.songArtist}>{s.artist}</div>
                      <div style={S.stats}>
                        <span style={S.stat}><Coins size={12} style={{ color: "var(--gold)" }} /> {s.tokens}</span>
                        <span style={S.stat}><Heart size={12} style={{ color: "var(--rose)" }} /> {s.voters.length}</span>
                        <span style={S.scoreChip}>{s.score}</span>
                      </div>
                    </div>
                    <div style={S.cardActions}>
                      <button style={{ ...S.voteBtn, ...(voted ? S.voteBtnOn : {}) }} onClick={() => toggleVote(s.id)}>
                        <Heart size={14} fill={voted ? "var(--rose)" : "none"} />
                        {voted ? "Voted" : "Vote"}
                      </button>
                      <button style={S.boostBtn} onClick={() => setBoostFor(s)}>
                        <Coins size={14} /> Boost
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <footer style={S.footer}>
            Prototype · contributions are demo tokens, not real money or live Spotify.
          </footer>
        </div>
      )}

      {boostFor && (
        <Modal onClose={() => setBoostFor(null)} title={`Boost \u201C${boostFor.title}\u201D`}>
          <p style={S.modalNote}>
            Spend tokens to push this song up the queue. {Math.round(settings.proceedsPct * 100)}% goes to the couple.
            <br />Your balance: <b style={{ color: "var(--gold)" }}>{balance} tokens</b>
          </p>
          <div style={S.chipRow}>
            {[5, 10, 25, 50].map((a) => (
              <button key={a} style={S.amtChip} disabled={a > balance} onClick={() => boost(boostFor.id, a)}>+{a}</button>
            ))}
          </div>
          <CustomAmount max={balance} onSubmit={(a) => boost(boostFor.id, a)} />
        </Modal>
      )}

      {showWallet && (
        <Modal onClose={() => setShowWallet(false)} title="Your Wallet">
          <div style={S.walletBig}><Coins size={20} style={{ color: "var(--gold)" }} /> {balance} <span style={S.walletSub}>tokens</span></div>
          <p style={S.modalNote}>
            1 token = {fmt(settings.tokenValue)}. Top up to keep boosting your favorites.
            <br /><span style={{ color: "var(--muted)", fontSize: 12 }}>(Demo top-ups — a real version connects a card via Stripe.)</span>
          </p>
          <div style={S.chipRow}>
            {[20, 50, 100, 200].map((a) => (
              <button key={a} style={S.amtChip} onClick={() => buyTokens(a)}>+{a} · {fmt(a * settings.tokenValue)}</button>
            ))}
          </div>
        </Modal>
      )}

      {showSettings && amOrganizer && (
        <Modal onClose={() => setShowSettings(false)} title="Organizer Settings">
          <Field label="Event name">
            <input style={S.input} value={settings.eventName} onChange={(e) => saveSettings({ eventName: e.target.value })} />
          </Field>
          <Field label={`Proceeds to couple · ${Math.round(settings.proceedsPct * 100)}%`}>
            <input type="range" min="0" max="100" value={settings.proceedsPct * 100}
              onChange={(e) => saveSettings({ proceedsPct: Number(e.target.value) / 100 })} style={S.range} />
          </Field>
          <Field label={`Ranking mix · ${Math.round(settings.moneyWeight * 100)}% money / ${Math.round((1 - settings.moneyWeight) * 100)}% votes`}>
            <input type="range" min="0" max="100" value={settings.moneyWeight * 100}
              onChange={(e) => saveSettings({ moneyWeight: Number(e.target.value) / 100 })} style={S.range} />
            <div style={S.rangeEnds}><span>Pure democracy</span><span>Pure money</span></div>
          </Field>
          <Field label={`Token value · ${fmt(settings.tokenValue)} each`}>
            <input type="range" min="10" max="200" value={settings.tokenValue * 100}
              onChange={(e) => saveSettings({ tokenValue: Number(e.target.value) / 100 })} style={S.range} />
          </Field>
        </Modal>
      )}
    </div>
  );
}

/* ============================ SUBCOMPONENTS ============================ */
function Gate({ name, setName, code, setCode, isOrganizer, setIsOrganizer, join, loading, gateError }) {
  return (
    <div style={S.gate}>
      <div style={S.gateCard}>
        <div style={S.logo}><Sparkles size={16} /> ENCORE</div>
        <h1 style={S.gateTitle}>The party picks the playlist.</h1>
        <p style={S.gateSub}>
          Guests bid tokens and vote to shape the live queue. Most of every contribution
          goes to the couple or organizer.
        </p>
        <Field label="Your name">
          <input style={S.input} placeholder="e.g. Alex" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Event code">
          <input style={S.input} placeholder="e.g. SARAH-JAMES" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <label style={S.checkRow} onClick={() => setIsOrganizer(!isOrganizer)}>
          <span style={{ ...S.checkbox, ...(isOrganizer ? S.checkboxOn : {}) }}>{isOrganizer && <Check size={12} />}</span>
          I'm the organizer (host / couple)
        </label>
        {gateError && <div style={S.gateError}>{gateError}</div>}
        <div style={S.gateBtns}>
          <button style={S.primaryBtn} disabled={loading} onClick={() => join(false)}>Join event <ChevronRight size={16} /></button>
          <button style={S.ghostBtn} disabled={loading} onClick={() => join(true)}>Create event</button>
        </div>
        <div style={S.gateHint}>Share one code with everyone at the event — you'll all see the same live queue.</div>
      </div>
    </div>
  );
}

function SplitRow({ label, val, pct, accent }) {
  return (
    <div style={S.splitRow}>
      <div style={S.splitTop}>
        <span style={{ color: "var(--muted)" }}>{label}</span>
        <span style={{ color: accent, fontWeight: 600 }}>{val}</span>
      </div>
      <div style={S.bar}><div style={{ ...S.barFill, width: `${pct * 100}%`, background: accent }} /></div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div style={{ marginBottom: 16 }}>
      <label style={S.fieldLabel}>{label}</label>
      {children}
    </div>
  );
}

function Modal({ title, children, onClose }) {
  return (
    <div style={S.overlay} onClick={onClose}>
      <div style={S.modal} className="enc-modal" onClick={(e) => e.stopPropagation()}>
        <div style={S.modalHead}>
          <h3 style={S.modalTitle}>{title}</h3>
          <button style={S.iconBtn} onClick={onClose}><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CustomAmount({ max, onSubmit }) {
  const [v, setV] = useState("");
  return (
    <div style={S.customRow}>
      <input style={{ ...S.input, flex: 1 }} type="number" min="1" placeholder="Custom amount"
        value={v} onChange={(e) => setV(e.target.value)} />
      <button style={S.primaryBtn} disabled={!v || Number(v) <= 0 || Number(v) > max}
        onClick={() => { onSubmit(Number(v)); setV(""); }}>Boost</button>
    </div>
  );
}

/* ============================ STYLES ============================ */
function Style() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Jost:wght@300;400;500;600&display=swap');
      * { box-sizing: border-box; }
      body { margin: 0; }
      input::placeholder { color: var(--muted); opacity: .7; }
      input[type=range]{ -webkit-appearance:none; appearance:none; height:4px; border-radius:4px;
        background:rgba(217,177,97,.2); outline:none; }
      input[type=range]::-webkit-slider-thumb{ -webkit-appearance:none; width:18px; height:18px;
        border-radius:50%; background:var(--gold); cursor:pointer; box-shadow:0 0 0 4px rgba(217,177,97,.15); }
      input[type=range]::-moz-range-thumb{ width:18px; height:18px; border:none; border-radius:50%;
        background:var(--gold); cursor:pointer; }
      .enc-toast{ animation: encPop .3s ease; }
      .enc-modal{ animation: encUp .28s cubic-bezier(.2,.8,.2,1); }
      @keyframes encPop { from{ opacity:0; transform:translate(-50%,-8px);} to{opacity:1;transform:translate(-50%,0);} }
      @keyframes encUp { from{ opacity:0; transform:translateY(16px);} to{opacity:1;transform:translateY(0);} }
      button { font-family: inherit; }
      button:disabled { opacity:.4; cursor:not-allowed; }
    `}</style>
  );
}

const S = {
  root: {
    "--bg": "#16120D", "--bg2": "#1F1A12", "--card": "#221C14", "--ivory": "#F4ECDD",
    "--muted": "#9C8E73", "--gold": "#D9B161", "--goldBright": "#EFC97A",
    "--rose": "#CF8472", "--line": "rgba(217,177,97,0.16)",
    minHeight: "100vh", background: "radial-gradient(120% 80% at 50% -10%, #241d14 0%, #16120D 55%)",
    color: "var(--ivory)", fontFamily: "'Jost', sans-serif", padding: "0 0 40px",
  },
  shell: { maxWidth: 720, margin: "0 auto", padding: "24px 18px" },
  gate: { minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 },
  gateCard: { maxWidth: 440, width: "100%", background: "var(--card)", border: "1px solid var(--line)", borderRadius: 20, padding: "34px 30px", boxShadow: "0 30px 80px rgba(0,0,0,.5)" },
  logo: { fontSize: 13, letterSpacing: 3, color: "var(--gold)", display: "flex", alignItems: "center", gap: 7, marginBottom: 22, fontWeight: 500 },
  gateTitle: { fontFamily: "'Cormorant Garamond', serif", fontSize: 38, lineHeight: 1.05, margin: "0 0 12px", fontWeight: 600 },
  gateSub: { color: "var(--muted)", fontSize: 15, lineHeight: 1.5, margin: "0 0 26px" },
  gateBtns: { display: "flex", gap: 10, marginTop: 4 },
  gateHint: { marginTop: 18, fontSize: 12.5, color: "var(--muted)", textAlign: "center", lineHeight: 1.5 },
  gateError: { background: "rgba(207,132,114,.12)", border: "1px solid rgba(207,132,114,.4)", color: "#E7A493", padding: "10px 12px", borderRadius: 10, fontSize: 13, marginBottom: 14 },
  fieldLabel: { display: "block", fontSize: 12.5, color: "var(--muted)", marginBottom: 7, letterSpacing: .3 },
  input: { width: "100%", background: "var(--bg2)", border: "1px solid var(--line)", color: "var(--ivory)", borderRadius: 11, padding: "12px 14px", fontSize: 15, outline: "none", fontFamily: "inherit" },
  checkRow: { display: "flex", alignItems: "center", gap: 10, fontSize: 14, color: "var(--ivory)", cursor: "pointer", margin: "4px 0 6px" },
  checkbox: { width: 20, height: 20, borderRadius: 6, border: "1.5px solid var(--line)", display: "flex", alignItems: "center", justifyContent: "center", color: "#16120D", background: "var(--bg2)" },
  checkboxOn: { background: "var(--gold)", borderColor: "var(--gold)" },
  primaryBtn: { flex: 1, background: "linear-gradient(135deg,var(--goldBright),var(--gold))", color: "#1A140C", border: "none", borderRadius: 11, padding: "12px 16px", fontSize: 15, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 },
  ghostBtn: { flex: 1, background: "transparent", color: "var(--ivory)", border: "1px solid var(--line)", borderRadius: 11, padding: "12px 16px", fontSize: 15, fontWeight: 500, cursor: "pointer" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 14, marginBottom: 18 },
  kicker: { fontSize: 10.5, letterSpacing: 2.5, color: "var(--gold)", display: "flex", alignItems: "center", gap: 6, marginBottom: 6 },
  eventName: { fontFamily: "'Cormorant Garamond', serif", fontSize: 30, margin: "0 0 10px", fontWeight: 600, lineHeight: 1.05 },
  subline: { display: "flex", gap: 8, flexWrap: "wrap" },
  pill: { fontSize: 11.5, color: "var(--muted)", background: "var(--bg2)", border: "1px solid var(--line)", borderRadius: 20, padding: "4px 10px", display: "inline-flex", alignItems: "center", gap: 5 },
  organizerPill: { color: "var(--gold)", borderColor: "rgba(217,177,97,.4)" },
  headBtns: { display: "flex", alignItems: "center", gap: 8 },
  iconBtn: { background: "var(--bg2)", border: "1px solid var(--line)", color: "var(--ivory)", width: 38, height: 38, borderRadius: 10, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" },
  walletBtn: { background: "var(--bg2)", border: "1px solid rgba(217,177,97,.35)", color: "var(--goldBright)", borderRadius: 10, padding: "0 13px", height: 38, fontSize: 15, fontWeight: 600, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 },
  walletSub: { fontSize: 11, color: "var(--muted)", fontWeight: 400 },
  proceeds: { display: "grid", gridTemplateColumns: "1fr 1.1fr", gap: 18, background: "linear-gradient(135deg,#241c11,#1b1610)", border: "1px solid var(--line)", borderRadius: 18, padding: 20, marginBottom: 22 },
  proceedsMain: { borderRight: "1px solid var(--line)", paddingRight: 16 },
  proceedsLabel: { fontSize: 12, color: "var(--rose)", display: "flex", alignItems: "center", gap: 6, marginBottom: 8 },
  proceedsBig: { fontFamily: "'Cormorant Garamond', serif", fontSize: 40, fontWeight: 600, lineHeight: 1, color: "var(--goldBright)" },
  proceedsNote: { fontSize: 12, color: "var(--muted)", marginTop: 8, lineHeight: 1.4 },
  proceedsSplit: { display: "flex", flexDirection: "column", gap: 11, justifyContent: "center" },
  proceedsTotal: { fontSize: 12, color: "var(--muted)", textAlign: "right", marginTop: 2 },
  splitRow: {},
  splitTop: { display: "flex", justifyContent: "space-between", fontSize: 12.5, marginBottom: 5 },
  bar: { height: 6, background: "rgba(255,255,255,.06)", borderRadius: 6, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 6, transition: "width .4s ease" },
  searchWrap: { marginBottom: 22, position: "relative" },
  searchBar: { display: "flex", alignItems: "center", gap: 10, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 13, padding: "12px 14px" },
  searchInput: { flex: 1, background: "transparent", border: "none", outline: "none", color: "var(--ivory)", fontSize: 15, fontFamily: "inherit" },
  clearBtn: { background: "transparent", border: "none", color: "var(--muted)", cursor: "pointer", display: "flex" },
  results: { marginTop: 8, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 13, overflow: "hidden" },
  resultRow: { width: "100%", display: "flex", alignItems: "center", gap: 12, padding: "11px 13px", background: "transparent", border: "none", borderBottom: "1px solid var(--line)", cursor: "pointer", color: "var(--ivory)" },
  thumbSm: { width: 34, height: 34, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,.85)", flexShrink: 0 },
  resTitle: { display: "block", fontSize: 14.5, fontWeight: 500 },
  resArtist: { display: "block", fontSize: 12, color: "var(--muted)" },
  listHead: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 14, color: "var(--ivory)", marginBottom: 12, fontWeight: 500 },
  listHeadHint: { fontSize: 11.5, color: "var(--muted)", fontWeight: 400 },
  list: { display: "flex", flexDirection: "column", gap: 10 },
  card: { display: "flex", alignItems: "center", gap: 13, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 14, padding: "12px 14px" },
  cardTop: { border: "1px solid rgba(217,177,97,.45)", background: "linear-gradient(135deg,#251d11,#1d1710)", boxShadow: "0 6px 30px rgba(217,177,97,.08)" },
  rank: { fontFamily: "'Cormorant Garamond', serif", fontSize: 22, fontWeight: 600, color: "var(--muted)", width: 22, textAlign: "center", flexShrink: 0 },
  thumb: { width: 50, height: 50, borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", color: "rgba(255,255,255,.85)", flexShrink: 0, position: "relative" },
  crown: { position: "absolute", top: -8, right: -8, background: "var(--gold)", color: "#1A140C", width: 22, height: 22, borderRadius: "50%", display: "flex", alignItems: "center", justifyContent: "center" },
  cardMid: { flex: 1, minWidth: 0 },
  songTitle: { fontSize: 15, fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" },
  songArtist: { fontSize: 12.5, color: "var(--muted)", marginBottom: 6 },
  stats: { display: "flex", alignItems: "center", gap: 12 },
  stat: { fontSize: 12.5, color: "var(--ivory)", display: "flex", alignItems: "center", gap: 4 },
  scoreChip: { fontSize: 11, fontWeight: 600, color: "var(--gold)", border: "1px solid var(--line)", borderRadius: 20, padding: "2px 9px", marginLeft: "auto" },
  cardActions: { display: "flex", flexDirection: "column", gap: 7, flexShrink: 0 },
  voteBtn: { display: "flex", alignItems: "center", gap: 5, background: "var(--bg2)", border: "1px solid var(--line)", color: "var(--ivory)", borderRadius: 9, padding: "7px 12px", fontSize: 13, cursor: "pointer", fontWeight: 500, minWidth: 92, justifyContent: "center" },
  voteBtnOn: { borderColor: "rgba(207,132,114,.55)", color: "var(--rose)" },
  boostBtn: { display: "flex", alignItems: "center", gap: 5, background: "linear-gradient(135deg,var(--goldBright),var(--gold))", border: "none", color: "#1A140C", borderRadius: 9, padding: "7px 12px", fontSize: 13, cursor: "pointer", fontWeight: 600, minWidth: 92, justifyContent: "center" },
  empty: { textAlign: "center", padding: "50px 20px", color: "var(--muted)", display: "flex", flexDirection: "column", alignItems: "center", gap: 12 },
  footer: { marginTop: 28, textAlign: "center", fontSize: 11.5, color: "var(--muted)", opacity: .8 },
  overlay: { position: "fixed", inset: 0, background: "rgba(10,8,5,.7)", backdropFilter: "blur(4px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20, zIndex: 50 },
  modal: { width: "100%", maxWidth: 420, background: "var(--card)", border: "1px solid var(--line)", borderRadius: 18, padding: 24, boxShadow: "0 30px 80px rgba(0,0,0,.6)" },
  modalHead: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 },
  modalTitle: { fontFamily: "'Cormorant Garamond', serif", fontSize: 24, margin: 0, fontWeight: 600 },
  modalNote: { fontSize: 13.5, color: "var(--muted)", lineHeight: 1.5, margin: "0 0 16px" },
  chipRow: { display: "flex", gap: 9, flexWrap: "wrap", marginBottom: 14 },
  amtChip: { flex: "1 1 0", minWidth: 70, background: "var(--bg2)", border: "1px solid var(--line)", color: "var(--ivory)", borderRadius: 10, padding: "11px 8px", fontSize: 13.5, fontWeight: 600, cursor: "pointer" },
  customRow: { display: "flex", gap: 9, alignItems: "center" },
  walletBig: { fontFamily: "'Cormorant Garamond', serif", fontSize: 40, fontWeight: 600, color: "var(--goldBright)", display: "flex", alignItems: "center", gap: 10, marginBottom: 6 },
  range: { width: "100%", marginTop: 6 },
  rangeEnds: { display: "flex", justifyContent: "space-between", fontSize: 11, color: "var(--muted)", marginTop: 6 },
  toast: { position: "fixed", top: 18, left: "50%", transform: "translateX(-50%)", background: "var(--gold)", color: "#1A140C", padding: "10px 18px", borderRadius: 30, fontSize: 13.5, fontWeight: 600, zIndex: 100, boxShadow: "0 10px 30px rgba(0,0,0,.4)" },
};
