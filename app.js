(() => {
"use strict";
const CFG = window.OPED_CONFIG || {};
const $ = s => document.querySelector(s);
const LKEY = "opedtier.v1";
const DEFAULT_TIERS = [["S","#ff7f7f"],["A","#ffbf7f"],["B","#ffdf7f"],["C","#bfff7f"],["D","#7fbfff"],["F","#c59bff"]];
const SEED = [
  ["Unravel","Tokyo Ghoul","TK from Ling tosite sigure","OP","1"],
  ["Guren no Yumiya","Attack on Titan","Linked Horizon","OP","1"],
  ["Again","Fullmetal Alchemist: Brotherhood","YUI","OP","1"],
  ["Gurenge","Demon Slayer","LiSA","OP","1"],
  ["Kaikai Kitan","Jujutsu Kaisen","Eve","OP","1"],
  ["Silhouette","Naruto Shippuden","KANA-BOON","OP","16"],
  ["The Day","My Hero Academia","Porno Graffitti","OP","1"],
  ["A Cruel Angel's Thesis","Neon Genesis Evangelion","Yoko Takahashi","OP",""],
  ["Kick Back","Chainsaw Man","Kenshi Yonezu","OP","1"],
  ["Idol","Oshi no Ko","YOASOBI","OP","1"],
  ["Hikaru Nara","Your Lie in April","Goose house","OP","1"],
  ["Lost in Paradise","Jujutsu Kaisen","ALI ft. AKLO","ED","1"],
  ["Akuma no Ko","Attack on Titan","Ai Higuchi","ED",""],
  ["Wind","Naruto","Akeboshi","ED","1"],
  ["Fly Me to the Moon","Neon Genesis Evangelion","Claire Littleton","ED",""],
  ["Chainsaw Blood","Chainsaw Man","Vaundy","ED","1"]
];

/* ---------- helpers ---------- */
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id" + Date.now() + Math.random().toString(16).slice(2));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ytId = u => { if(!u) return ""; u = u.trim(); if(/^[\w-]{11}$/.test(u)) return u;
  const m = u.match(/(?:youtu\.be\/|v=|\/embed\/|\/shorts\/|\/live\/)([\w-]{11})/); return m ? m[1] : ""; };
const hue = s => [...String(s)].reduce((a,c)=>(a*31+c.charCodeAt(0))%360,7);
const initials = s => String(s).split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join("").toUpperCase();
const typeName = s => (s.type === "ED" ? "Ending" : "Opening") + (s.num ? " " + s.num : "");
const toast = m => { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(()=>t.classList.remove("on"), 2200); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
// at = AnimeThemes video: { v: video link, a: audio link, anime: anime slug, theme: theme slug (OP1), cover: cover image }
const mkSong = o => ({ id: uid(), title: "", anime: "", artist: "", type: "OP", num: "", yt: "", at: null, tier: "", elo: 1000, games: 0, ...o });
const mkList = (name, songs=[]) => ({ id: uid(), name, tiers: DEFAULT_TIERS.map(([n,c])=>({n,c})), songs });
const seedList = () => mkList("Starter OP/ED list", SEED.map(([title,anime,artist,type,num])=>mkSong({title,anime,artist,type,num})));
const hasVideo = s => !!(s.at?.v || s.yt);
const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
function thumb(s, extra = ""){
  const img = s.at?.cover || (s.yt ? `https://i.ytimg.com/vi/${s.yt}/mqdefault.jpg` : "");
  const st = img ? `background-image:url('${esc(img)}')` : `background:hsl(${hue(s.anime)} 55% 38%)`;
  return `<div class="thumb${s.at?.cover ? " art" : ""}" style="${st}">${img ? "" : esc(initials(s.anime))}${extra}</div>`;
}

/* ---------- state ---------- */
let store; try { store = JSON.parse(localStorage.getItem(LKEY)); } catch(e) {}
if (!store || !Array.isArray(store.lists) || !store.lists.length) store = { lists: [seedList()], cur: null };
if (!store.lists.find(l => l.id === store.cur)) store.cur = store.lists[0].id;
let view = "tier", filter = "all", query = "", sel = null, hist = [];
const L = () => store.lists.find(l => l.id === store.cur);
const findSong = id => L().songs.find(s => s.id === id);

/* ---------- saving (local + cloud) ---------- */
let sb = null, user = null;
const dirty = new Set();
function saveLocal(){ try { localStorage.setItem(LKEY, JSON.stringify(store)); } catch(e) {} }
function commit(listId = store.cur){ saveLocal(); if (user) { dirty.add(listId); clearTimeout(commit.t); commit.t = setTimeout(flush, 800); } }
async function flush(){
  if (!sb || !user) return;
  const ids = [...dirty]; dirty.clear();
  const rows = ids.map(id => store.lists.find(l => l.id === id)).filter(Boolean)
    .map(l => ({ id: l.id, user_id: user.id, owner_name: displayName(), name: l.name, data: l, updated_at: new Date().toISOString() }));
  if (!rows.length) return;
  const { error } = await sb.from("tierlists").upsert(rows);
  if (error) { console.error(error); toast("Couldn't save to your account"); ids.forEach(i => dirty.add(i)); }
}
function snap(){ hist.push(JSON.stringify(L())); if (hist.length > 60) hist.shift(); }

/* ---------- accounts (Supabase + Discord) ---------- */
const displayName = () => user ? (user.user_metadata?.full_name || user.user_metadata?.name || user.user_metadata?.user_name || "You") : "";
function renderAcct(){
  const a = $("#acct");
  if (!sb) { a.innerHTML = '<small style="opacity:.85">Saving in this browser</small>'; return; }
  if (!user) { a.innerHTML = '<button class="discord" id="login">Log in with Discord</button>'; $("#login").onclick = () =>
    sb.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: location.origin + location.pathname } }); return; }
  const av = user.user_metadata?.avatar_url;
  a.innerHTML = `${av ? `<img src="${esc(av)}" alt="">` : ""}<span>${esc(displayName())}</span><button id="logout">Log out</button>`;
  $("#logout").onclick = async () => { await flush(); await sb.auth.signOut(); };
}
async function loadCloud(){
  const { data, error } = await sb.from("tierlists").select("id,name,data").eq("user_id", user.id).order("updated_at", { ascending: false });
  if (error) { console.error(error); toast("Couldn't load your lists"); return; }
  if (!data.length) { store.lists.forEach(l => dirty.add(l.id)); await flush(); toast("Your lists are now saved to your account"); return; }
  store.lists = data.map(r => ({ ...r.data, id: r.id, name: r.name }));
  if (!store.lists.find(l => l.id === store.cur)) store.cur = store.lists[0].id;
  saveLocal(); renderAll();
}
if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase) {
  sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  sb.auth.onAuthStateChange((ev, session) => {
    const was = user?.id; user = session?.user || null; renderAcct();
    if (user && user.id !== was) loadCloud();
  });
}

/* ---------- AnimeThemes (animethemes.moe) ---------- */
const AT_API = "https://graphql.animethemes.moe/";
const AT_FRAGS = `
fragment T on AnimeTheme { type slug song { title { romaji native } performances { alias artist { name { main } } } }
  animethemeentries { version nsfw spoiler videos { nodes { link priority audio { link } } } } }
fragment A on Anime { slug title { romaji english } images(facet: LARGE_COVER) { nodes { link } } }`;
async function atQuery(q, variables){
  const r = await fetch(AT_API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: AT_FRAGS + q, variables }) });
  if (r.status === 429) { await sleep(5000); return atQuery(q, variables); }   // rate limit: 90 requests a minute
  if (!r.ok) throw new Error("AnimeThemes " + r.status);
  const j = await r.json(); if (j.errors) throw new Error(j.errors[0].message);
  return j.data;
}
// Flatten the different search result shapes into one list of themes, each with its anime attached.
function flatThemes(...parts){
  const out = [], seen = new Set();
  const add = (t, a) => { const k = a.slug + "/" + t.slug; if (seen.has(k) || !atFrom({ ...t, anime: a })) return; seen.add(k); out.push({ ...t, anime: a }); };
  for (const d of parts) {
    d?.animethemes?.forEach(t => add(t, t.anime));
    d?.anime?.forEach(a => a.animethemes.forEach(t => add(t, a)));
    d?.artists?.forEach(ar => ar.performances.forEach(p => p.song.animethemes.forEach(t => add(t, t.anime))));
  }
  return out;
}
const tNum = t => (t.slug.match(/\d+/) || ["1"])[0];
const tType = t => t.type === "ED" ? "ED" : "OP";
const tTitle = t => t.song?.title?.romaji || t.song?.title?.native || "Untitled";
const tArtist = t => (t.song?.performances || []).map(p => p.alias || p.artist.name.main).join(", ");
const aName = a => a.title.english || a.title.romaji;
function atFrom(t){
  const es = t.animethemeentries || [];
  const e = es.find(e => !e.nsfw && e.videos.nodes.length) || es.find(e => e.videos.nodes.length);
  if (!e) return null;
  const v = [...e.videos.nodes].sort((x, y) => y.priority - x.priority)[0];
  return { v: v.link, a: v.audio?.link || "", anime: t.anime.slug, theme: t.slug, cover: t.anime.images?.nodes?.[0]?.link || "" };
}
const songFromTheme = t => mkSong({ title: tTitle(t), anime: aName(t.anime), artist: tArtist(t), type: tType(t), num: tNum(t), at: atFrom(t) });
const atKey = s => s.at ? s.at.anime + "/" + s.at.theme : "";

// How well a theme fits a song the user typed in.
const norm = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");
const sim = (a, b) => { a = norm(a); b = norm(b); if (!a || !b) return 0; if (a === b) return 1;
  return a.length > 2 && b.length > 2 && (a.includes(b) || b.includes(a)) ? .6 : 0; };
function fit(t, s){
  const ti = Math.max(sim(t.song?.title?.romaji, s.title), sim(t.song?.title?.native, s.title));
  const an = Math.max(sim(t.anime.title.english, s.anime), sim(t.anime.title.romaji, s.anime));
  const ty = tType(t) === s.type, nm = !s.num || tNum(t) === String(+s.num);
  return { ti, an, ty, nm, score: ti * 4 + an * 3 + (ty ? 1 : -3) + (nm ? 1 : -1) };
}
const ranked = (themes, s) => themes.map(t => ({ t, f: fit(t, s) })).sort((a, b) => b.f.score - a.f.score);
function bestMatch(themes, s){
  const top = ranked(themes, s)[0]; if (!top) return null;
  const { ti, an, ty, nm } = top.f;
  const same = themes.filter(x => x.anime.slug === top.t.anime.slug && tType(x) === tType(top.t)).length;
  const ok = (ti >= .6 && an > 0) || (ti === 1 && ty) || (an > 0 && ty && nm && (s.num || same === 1));
  return ok ? top.t : null;
}
// Search by song title and by anime name in one request.
async function candidates(s){
  const d = await atQuery(`query($a:String!,$b:String!){
    a: search(search:$a, first:8){ animethemes { ...T anime { ...A } } }
    b: search(search:$b, first:3){ anime { ...A animethemes { ...T } } } }`, { a: s.title || s.anime, b: s.anime || s.title });
  return flatThemes(d.a, d.b);
}
async function freeSearch(q){
  const d = await atQuery(`query($q:String!){ search(search:$q, first:6){
    animethemes { ...T anime { ...A } }
    anime { ...A animethemes { ...T } }
    artists { performances { song { animethemes { ...T anime { ...A } } } } } } }`, { q });
  return flatThemes(d.search).slice(0, 60);
}
function applyTheme(s, t){
  s.at = atFrom(t); delete s.atMiss;
  if (!s.artist) s.artist = tArtist(t);
  if (!s.num) s.num = tNum(t);
}
// true = matched, false = not on AnimeThemes (remembered as atMiss so it isn't looked up on every visit), null = network error
async function autoMatch(s){
  if (s.at?.v) return true;
  try { const t = bestMatch(await candidates(s), s); if (t) { applyTheme(s, t); return true; } }
  catch(e) { console.error(e); return null; }
  s.atMiss = true; return false;
}
// Match every song in the current list that has no video yet, one at a time, in the background.
// loud = started from the "Find videos" button: retry earlier misses and show progress.
let matcher = null, renderLater = false;
async function matchMissing(loud = false){
  if (loud) L().songs.forEach(s => { if (!s.at?.v) delete s.atMiss; });
  if (matcher) { if (loud) matcher.loud = true; return; }
  if (!L().songs.some(s => !s.at?.v && !s.atMiss)) return;
  const m = matcher = { loud, found: 0, tried: 0, failed: false };
  renderTier();
  for (;;) {
    const list = L(), todo = list.songs.filter(x => !x.at?.v && !x.atMiss);
    if (!todo.length) break;
    if (m.loud) toast(`Matching on AnimeThemes… ${todo.length} to go`);
    const r = await autoMatch(todo[0]);
    if (r === null) { m.failed = true; break; }
    m.tried++; if (r) m.found++;
    commit(list.id);
    if (L() === list) softRender();
    await sleep(700);   // stay under AnimeThemes' 90 requests a minute
  }
  matcher = null; renderTier();
  if (m.failed) toast("Couldn't reach AnimeThemes. Try “Find videos” again in a bit.");
  else if (m.loud) toast(m.found === m.tried ? `Found all ${m.found}` : `Found ${m.found} of ${m.tried}. For the rest, select a song and use “Pick video”.`);
}
// Re-render without yanking a card out from under a drag in progress.
function softRender(){
  if (dragId) { renderLater = true; return; }
  if (view === "tier") renderTier();
  if (view === "versus") renderVersus();
}
// AnimeThemes sometimes re-encodes a video under a new file name. Look the theme up again to get the current link.
const refreshed = new Set();
async function refreshAT(s){
  if (!s?.at?.anime || refreshed.has(s.id)) return false;
  refreshed.add(s.id);
  try {
    const d = await atQuery(`query($a:String!,$t:String!){ anime(slug:$a){ ...A animethemes(slug:$t){ ...T } } }`, { a: s.at.anime, t: s.at.theme });
    const t = d.anime?.animethemes?.[0], at = t && atFrom({ ...t, anime: d.anime });
    if (at && at.v !== s.at.v) { s.at = at; commit(); return true; }
  } catch(e) { console.error(e); }
  return false;
}

/* ---------- players: AnimeThemes video, YouTube as a fallback ---------- */
let ytReady = !!(window.YT && window.YT.Player), playing = null;
const prevReady = window.onYouTubeIframeAPIReady;
window.onYouTubeIframeAPIReady = () => { ytReady = true; prevReady && prevReady(); };
function mkPlayer(videoSel, ytSel, ytVars){
  const v = $(videoSel), box = $(ytSel); let yt = null;
  const p = {
    song: null,
    play(s){
      p.song = s;
      if (s.at?.v) {
        yt?.stopVideo?.(); box.hidden = true; v.hidden = false;
        if (v.getAttribute("src") !== s.at.v) v.src = s.at.v; else v.currentTime = 0;
        v.play().catch(e => { if (e.name === "NotAllowedError") toast("Your browser blocked autoplay. Press play on the video."); });
        return true;
      }
      if (s.yt) {
        v.pause(); v.hidden = true; box.hidden = false;
        if (!ytReady) { toast("YouTube player still loading, try again"); return false; }
        if (!yt) yt = new YT.Player(box.firstElementChild, { videoId: s.yt, playerVars: ytVars });
        else yt.loadVideoById(s.yt);
        return true;
      }
      return false;
    },
    pause(){ v.pause(); yt?.pauseVideo?.(); },
    stop(){ v.pause(); v.removeAttribute("src"); v.load(); yt?.stopVideo?.(); p.song = null; }
  };
  v.addEventListener("error", async () => {
    const s = p.song; if (!s?.at || v.getAttribute("src") !== s.at.v) return;
    if (await refreshAT(s)) { p.play(s); return; }
    if (s.yt) { const keep = s.at; s.at = null; p.play(s); s.at = keep; toast("AnimeThemes video failed, playing the YouTube link"); }
    else toast("This video won't load right now");
  });
  return p;
}
const dock = mkPlayer("#dockVideo", "#dockYT", { autoplay: 1, playsinline: 1, rel: 0 });
const blind = mkPlayer("#blindVideo", "#blindYT", { autoplay: 1, playsinline: 1, controls: 0, rel: 0 });

async function play(s){
  if (!s) return;
  if (!hasVideo(s)) {
    toast("Looking it up on AnimeThemes…");
    const r = await autoMatch(s); commit();
    if (r) softRender();
    else { toast(r === null ? "Couldn't reach AnimeThemes. Try again in a bit." : "Couldn't find it. Select the song and use “Pick video”."); return; }
  }
  $("#dock").hidden = false; $("#dockTitle").textContent = `${s.title} · ${s.anime} ${typeName(s)}`;
  blind.pause();
  if (dock.play(s)) { playing = s.id; renderTier(); }
}
$("#dockClose").onclick = () => { dock.stop(); $("#dock").hidden = true; playing = null; renderTier(); };

/* ---------- list picker ---------- */
function renderLists(){
  $("#listSel").innerHTML = store.lists.map(l => `<option value="${esc(l.id)}"${l.id === store.cur ? " selected" : ""}>${esc(l.name)}</option>`).join("");
}
$("#listSel").onchange = e => { store.cur = e.target.value; sel = null; hist = []; saveLocal(); renderAll(); };

/* ---------- dialog helper ---------- */
function ask(title, body, okText = "OK"){
  return new Promise(res => {
    const d = $("#dlg"); $("#dlgTitle").textContent = title; $("#dlgBody").innerHTML = body; $("#dlgOk").textContent = okText;
    $("#dlgOk").hidden = !okText;
    d.returnValue = ""; d.showModal();
    d.querySelector("input:not([type=hidden]),textarea,select")?.focus();
    d.addEventListener("close", () => res(d.returnValue === "ok" ? new FormData($("#dlgForm")) : null), { once: true });
  });
}
const songFields = (s = {}) => `
  <label>Song title<input name="title" required value="${esc(s.title)}"></label>
  <label>Anime<input name="anime" required value="${esc(s.anime)}"></label>
  <label>Artist<input name="artist" value="${esc(s.artist)}"></label>
  <label>Type<select name="type"><option${s.type !== "ED" ? " selected" : ""}>OP</option><option${s.type === "ED" ? " selected" : ""}>ED</option></select></label>
  <label>Number<input name="num" value="${esc(s.num)}"></label>
  <label>YouTube link (backup)<input name="url" value="${s.yt ? "https://youtu.be/" + esc(s.yt) : ""}" placeholder="https://youtu.be/..."></label>`;
const readSong = f => ({ title: f.get("title").trim(), anime: f.get("anime").trim(), artist: (f.get("artist")||"").trim(),
  type: f.get("type") === "ED" ? "ED" : "OP", num: (f.get("num")||"").trim(), yt: ytId(f.get("url")||"") });

$("#newList").onclick = async () => {
  const f = await ask("New tier list", `<label>Name<input name="name" required placeholder="Shonen openings"></label>
    <label><span><input type="checkbox" name="copy" style="min-height:0"> Copy songs from “${esc(L().name)}” (unranked)</span></label>`, "Create");
  if (!f) return;
  const songs = f.get("copy") ? L().songs.map(s => mkSong({ ...s, id: uid(), tier: "", elo: 1000, games: 0 })) : [];
  const l = mkList(f.get("name").trim(), songs); store.lists.unshift(l); store.cur = l.id; hist = []; commit(l.id); renderAll();
};
$("#renameList").onclick = async () => {
  const f = await ask("Rename list", `<label>Name<input name="name" required value="${esc(L().name)}"></label>`, "Save");
  if (!f) return; L().name = f.get("name").trim(); commit(); renderLists();
};
$("#deleteList").onclick = async () => {
  const f = await ask("Delete this list?", `<p>“${esc(L().name)}” and all its rankings will be gone for good.</p>`, "Delete");
  if (!f) return;
  const id = store.cur; store.lists = store.lists.filter(l => l.id !== id);
  if (!store.lists.length) store.lists.push(seedList());
  store.cur = store.lists[0].id; saveLocal(); hist = [];
  if (sb && user) { await sb.from("tierlists").delete().eq("id", id); commit(store.cur); }
  renderAll();
};

/* ---------- import / export ---------- */
function parseItem(raw){
  let t = raw.trim(); if (!t) return null;
  const yt = ytId((t.match(/https?:\/\/\S+/) || [""])[0]); t = t.replace(/https?:\/\/\S+/, "").trim();
  let type = /\b(ED|ending)\s*#?\d*\b/i.test(t) ? "ED" : "OP", num = "", title = t, anime = "", artist = "";
  let m = t.match(/^(.+?)\s*\((.+)\)\s*$/);                       // Title (Anime OP 1)
  if (m) { title = m[1]; anime = m[2]; }
  else if ((m = t.match(/^(.+?)\s+[-–—]\s+(.+)$/))) {             // Anime OP1 - Title
    if (/\b(OP|ED|opening|ending)\s*\d*\b/i.test(m[1])) { anime = m[1]; title = m[2]; } else { title = m[1]; anime = m[2]; }
  }
  const tm = anime.match(/\b(OP|ED|opening|ending)\s*#?(\d*)\b/i);
  if (tm) { num = tm[2] || ""; anime = anime.replace(tm[0], "").trim(); }
  const by = title.match(/^(.+?)\s+by\s+(.+)$/i); if (by) { title = by[1]; artist = by[2]; }
  return mkSong({ title: title.trim().replace(/^["“]|["”]$/g,""), anime: anime.replace(/[,;]$/,"").trim(), artist, type, num, yt });
}
function parseText(txt, name){
  const l = mkList(name, []); const tiers = [];
  let curTier = "";
  for (const line of txt.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = line.match(/^\s*([A-Za-z0-9+\-]{1,4})(?:\s*tier\s*[:|\-–—]|\s*[:|])\s*(.*)$/i);
    if (m) { curTier = m[1].toUpperCase(); if (!tiers.includes(curTier)) tiers.push(curTier);
      m[2].split(/\s*[;,]\s*(?![^()]*\))/).map(parseItem).filter(Boolean).forEach(s => { s.tier = curTier; l.songs.push(s); }); }
    else { const s = parseItem(line.replace(/^\s*[-*•\d.]+\s+/, "")); if (s) { s.tier = curTier; l.songs.push(s); } }
  }
  const colors = Object.fromEntries(DEFAULT_TIERS);
  const extra = tiers.filter(t => !colors[t]);
  l.tiers = [...DEFAULT_TIERS.map(([n,c]) => ({n,c})), ...extra.map((n,i) => ({ n, c: `hsl(${(i*57)%360} 70% 72%)` }))];
  return l;
}
$("#importBtn").onclick = async () => {
  const f = await ask("Import tier lists", `
    <p class="hint">Paste an old list. One tier per line works, like:<br><code>S: Gurenge (Demon Slayer OP 1), Unravel (Tokyo Ghoul OP)</code><br>
    Lines with no tier go to Unranked. A JSON export from this site works too. Afterwards, hit “Find videos” to match everything on AnimeThemes.</p>
    <label>List name<input name="name" required placeholder="Our old list"></label>
    <textarea name="txt" placeholder="S: ...&#10;A: ..."></textarea>
    <label>Or a file (.txt / .json)<input type="file" name="file" accept=".txt,.json,text/plain,application/json"></label>`, "Import");
  if (!f) return;
  let txt = f.get("txt"); const file = f.get("file"); if (file && file.size) txt = await file.text();
  let made = [];
  try {
    const j = JSON.parse(txt);
    (Array.isArray(j) ? j : [j]).forEach(x => made.push({ ...mkList(x.name || f.get("name"), []), tiers: x.tiers || mkList("").tiers,
      songs: (x.songs || []).map(s => mkSong({ ...s, id: uid() })) }));
  } catch(e) { made = [parseText(txt, f.get("name").trim())]; }
  made.forEach(l => { store.lists.unshift(l); commit(l.id); });
  store.cur = made[0].id; hist = []; renderAll();
  toast(`Imported ${made.reduce((a,l)=>a+l.songs.length,0)} songs`);
};
$("#exportBtn").onclick = async () => {
  const l = L();
  const text = l.tiers.map(t => `${t.n}: ` + l.songs.filter(s => s.tier === t.n).map(s => `${s.title} (${s.anime} ${s.type}${s.num ? " " + s.num : ""})`).join(", ")).join("\n");
  const f = await ask("Export", `<p class="hint">Copy as text to paste in Discord, or download a backup file you can import later.</p><textarea readonly>${esc(text)}</textarea>`, "Download backup");
  if (!f) return;
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(l, null, 2)], { type: "application/json" }));
  a.download = l.name.replace(/[^\w\- ]+/g, "").trim() + ".json"; a.click();
};

/* ---------- tier view ---------- */
function card(s){
  return `<div class="card${sel === s.id ? " sel" : ""}${playing === s.id ? " playing" : ""}" draggable="true" data-id="${esc(s.id)}" tabindex="0" role="button" aria-label="${esc(s.title)}, ${esc(s.anime)} ${esc(typeName(s))}">
    ${thumb(s, `<button class="pb" aria-label="Play ${esc(s.title)}">${ICON_PLAY}</button>`)}
    <div class="meta"><b>${esc(s.title)}</b><small><span class="tag ${esc(s.type)}">${esc(s.type)}${esc(s.num)}</span>${esc(s.anime)}</small></div></div>`;
}
function visible(s){
  if (filter !== "all" && s.type !== filter) return false;
  if (!query) return true;
  return (s.title + " " + s.anime + " " + s.artist).toLowerCase().includes(query);
}
function renderTier(){
  const l = L();
  $("#board").innerHTML = l.tiers.map(t => {
    const list = l.songs.filter(s => s.tier === t.n && visible(s));
    return `<div class="row" data-t="${esc(t.n)}"><button class="lab" style="background:${esc(t.c)}" data-t="${esc(t.n)}" aria-label="Move to ${esc(t.n)} tier">${esc(t.n)}</button>
      <div class="zone" data-t="${esc(t.n)}">${list.map(card).join("")}</div></div>`;
  }).join("");
  const tierNames = new Set(l.tiers.map(t => t.n));
  const pool = l.songs.filter(s => (!s.tier || !tierNames.has(s.tier)) && visible(s));
  $("#pool").innerHTML = pool.length ? pool.map(card).join("") : `<div class="empty">${l.songs.length ? "Everything's ranked. Nice." : "No songs yet. Search AnimeThemes below or import an old list."}</div>`;
  const s = sel && findSong(sel);
  $("#sheet").classList.toggle("on", !!s); document.body.classList.toggle("sheeton", !!s);
  if (s) $("#selName").textContent = `${s.title} → tap a tier`;
  const missing = l.songs.filter(x => !x.at?.v).length;
  $("#findAll").hidden = !missing; $("#findAll").disabled = !!matcher;
  $("#findAll").textContent = matcher ? "Finding videos…" : `Find videos (${missing})`;
}
function move(id, tier, beforeId){
  const l = L(), i = l.songs.findIndex(s => s.id === id); if (i < 0) return;
  snap(); const [s] = l.songs.splice(i, 1); s.tier = tier;
  const j = beforeId ? l.songs.findIndex(x => x.id === beforeId) : -1;
  j < 0 ? l.songs.push(s) : l.songs.splice(j, 0, s); commit();
}

document.addEventListener("click", e => {
  if (view !== "tier" || e.target.closest("dialog,.sheet,.dock,header,form,.atres")) return;
  const pb = e.target.closest(".pb"); if (pb) { e.stopPropagation(); play(findSong(pb.closest(".card").dataset.id)); return; }
  const c = e.target.closest(".card"), zone = e.target.closest("[data-t]");
  if (c && !(sel && sel !== c.dataset.id)) { sel = sel === c.dataset.id ? null : c.dataset.id; renderTier(); return; }
  if (sel && zone) { move(sel, zone.dataset.t, c && c.dataset.id !== sel ? c.dataset.id : null); sel = null; renderTier(); }
});
document.addEventListener("dblclick", e => {
  const th = e.target.closest(".card .thumb"); if (!th) return;
  sel = null; play(findSong(th.closest(".card").dataset.id));
});
document.addEventListener("keydown", e => {
  if (e.target.closest?.("input,textarea,select,dialog,video")) return;
  const c = e.target.closest?.(".card");
  if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); c.click(); }
  if (c && e.key.toLowerCase() === "p") play(findSong(c.dataset.id));
  if (sel) { const t = L().tiers.find(t => t.n.toLowerCase() === e.key.toLowerCase()); if (t) { move(sel, t.n); sel = null; renderTier(); } }
  if (e.key === "Escape" && sel) { sel = null; renderTier(); }
});

let dragId = null;
const clearTargets = () => document.querySelectorAll(".target").forEach(x => x.classList.remove("target"));
document.addEventListener("dragstart", e => { const c = e.target.closest(".card"); if (!c) return; dragId = c.dataset.id; hideTip(); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", dragId); });
document.addEventListener("dragover", e => { const z = e.target.closest(".zone,.row"); if (!dragId || !z) return; e.preventDefault(); clearTargets(); (z.closest(".row") || z).classList.add("target"); });
document.addEventListener("drop", e => { const z = e.target.closest("[data-t]"); if (!dragId || !z) return; e.preventDefault(); const c = e.target.closest(".card");
  move(dragId, z.dataset.t, c && c.dataset.id !== dragId ? c.dataset.id : null); dragId = null; sel = null; clearTargets(); renderTier(); });
document.addEventListener("dragend", () => { dragId = null; clearTargets(); if (renderLater) { renderLater = false; softRender(); } });

/* hover tooltip */
const tip = $("#tip"), fine = matchMedia("(hover:hover)").matches;
function hideTip(){ tip.classList.remove("on"); }
if (fine) {
  document.addEventListener("mouseover", e => { const c = e.target.closest(".card"); if (!c) return hideTip(); const s = findSong(c.dataset.id); if (!s) return;
    tip.textContent = `${s.anime} — ${typeName(s)}\n“${s.title}”${s.artist ? " by " + s.artist : ""}\n${s.at?.v ? "Double-click to play" : s.yt ? "Double-click to play (YouTube)" : "Double-click to find and play"}`; tip.classList.add("on"); });
  document.addEventListener("mousemove", e => { if (!tip.classList.contains("on")) return;
    const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8), y = e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18;
    tip.style.left = x + "px"; tip.style.top = y + "px"; });
}

/* AnimeThemes result rows, shared by the add search and the picker */
function atRow(t, i, action){
  const at = atFrom(t), s = { anime: aName(t.anime), at }, artist = tArtist(t);
  return `<div class="atrow">${thumb(s)}
    <div class="meta"><b>${esc(tTitle(t))}</b><small><span class="tag ${tType(t)}">${tType(t)}${esc(tNum(t))}</span>${esc(aName(t.anime))}${artist ? " · " + esc(artist) : ""}</small></div>
    <button type="button" class="atplay" data-prev="${i}" aria-label="Preview">${ICON_PLAY}</button>${action}</div>`;
}
function preview(t){ const s = songFromTheme(t); $("#dock").hidden = false; $("#dockTitle").textContent = `Preview: ${s.title} · ${s.anime} ${typeName(s)}`; playing = null; dock.play(s); }

/* sheet actions */
$("#sDone").onclick = () => { sel = null; renderTier(); };
$("#sUnrank").onclick = () => { move(sel, ""); sel = null; renderTier(); };
$("#sDel").onclick = () => { snap(); L().songs = L().songs.filter(s => s.id !== sel); sel = null; commit(); renderTier(); toast("Removed. Undo brings it back."); };
$("#sEdit").onclick = async () => { const s = findSong(sel); const f = await ask("Edit song", songFields(s), "Save"); if (!f) return;
  snap(); Object.assign(s, readSong(f)); delete s.atMiss; commit(); renderTier(); matchMissing(); };
$("#sPick").onclick = async () => {
  const s = findSong(sel); if (!s) return;
  let results = [];
  const done = ask(`Pick the video for “${s.title}”`, `
    <div class="atsearch"><input id="pickQ" type="search" value="${esc(s.title)}" placeholder="Song, anime or artist"><button type="button" id="pickGo">Search</button></div>
    <input type="hidden" name="pick" id="pickVal">
    <div id="pickRes" class="atres"><p class="hint">Searching AnimeThemes…</p></div>`, "");
  const show = list => { results = list; $("#pickRes").innerHTML = list.length
    ? list.map((t, i) => atRow(t, i, `<button type="button" class="primary" data-use="${i}">Use</button>`)).join("")
    : '<p class="hint">Nothing found. Try the anime\'s Japanese name, or the artist.</p>'; };
  const go = async q => { $("#pickRes").innerHTML = '<p class="hint">Searching AnimeThemes…</p>';
    try { show(q ? await freeSearch(q) : ranked(await candidates(s), s).map(x => x.t)); } catch(e) { $("#pickRes").innerHTML = '<p class="hint">Couldn\'t reach AnimeThemes. Try again in a bit.</p>'; } };
  $("#pickGo").onclick = () => go($("#pickQ").value.trim());
  $("#pickQ").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); go($("#pickQ").value.trim()); } };
  $("#pickRes").onclick = e => {
    const p = e.target.closest("[data-prev]"); if (p) return preview(results[p.dataset.prev]);
    const u = e.target.closest("[data-use]"); if (u) { $("#pickVal").value = u.dataset.use; $("#dlg").close("ok"); }
  };
  go("");
  const f = await done; if (!f || f.get("pick") === "") return;
  snap(); applyTheme(s, results[+f.get("pick")]); commit(); renderTier(); toast("Video set");
};
$("#findAll").onclick = () => matchMissing(true);
$("#undo").onclick = () => { if (!hist.length) return toast("Nothing to undo"); const prev = JSON.parse(hist.pop()); const i = store.lists.findIndex(l => l.id === prev.id); store.lists[i] = prev; sel = null; commit(); renderTier(); };
$("#filt").onclick = e => { const b = e.target.closest("button"); if (!b) return; filter = b.dataset.f; document.querySelectorAll("#filt button").forEach(x => x.setAttribute("aria-pressed", x === b)); renderTier(); };
$("#search").oninput = e => { query = e.target.value.trim().toLowerCase(); renderTier(); };
$("#addForm").onsubmit = async e => {
  e.preventDefault(); snap(); const s = mkSong(readSong(new FormData(e.target))); L().songs.push(s); commit(); e.target.reset(); renderTier();
  toast("Added to Unranked. Looking for its video…");
  const r = await autoMatch(s); commit(); softRender();
  toast(r ? "Added, and found it on AnimeThemes" : r === null ? "Added. Couldn't reach AnimeThemes, it'll try again later."
    : "Added. Couldn't find it on AnimeThemes, use “Pick video” to search.");
};

/* add songs by searching AnimeThemes */
let addResults = [];
function renderAddResults(){
  const have = new Set(L().songs.map(atKey));
  $("#atResults").innerHTML = addResults.map((t, i) => {
    const added = have.has(t.anime.slug + "/" + t.slug);
    return atRow(t, i, added ? '<button type="button" disabled>Added</button>' : `<button type="button" class="primary" data-add="${i}">Add</button>`);
  }).join("");
}
$("#atForm").onsubmit = async e => {
  e.preventDefault(); const q = $("#atQ").value.trim(); if (!q) return;
  $("#atResults").innerHTML = '<p class="hint">Searching…</p>';
  try { addResults = await freeSearch(q); renderAddResults();
    if (!addResults.length) $("#atResults").innerHTML = '<p class="hint">Nothing found. Try the anime\'s Japanese name, or the artist.</p>'; }
  catch(err) { console.error(err); $("#atResults").innerHTML = '<p class="hint">Couldn\'t reach AnimeThemes. Try again in a bit.</p>'; }
};
$("#atResults").onclick = e => {
  const p = e.target.closest("[data-prev]"); if (p) return preview(addResults[p.dataset.prev]);
  const a = e.target.closest("[data-add]"); if (!a) return;
  snap(); L().songs.push(songFromTheme(addResults[a.dataset.add])); commit(); renderTier(); renderAddResults(); toast("Added to Unranked");
};

/* ---------- blind mode ---------- */
let blindSong = null;
function blindPool(){ const names = new Set(L().tiers.map(t => t.n)); return L().songs.filter(s => hasVideo(s) && (!s.tier || !names.has(s.tier))); }
function renderBlindTiers(){
  $("#blindTiers").innerHTML = L().tiers.map(t => `<button data-t="${esc(t.n)}" style="background:${esc(t.c)}">${esc(t.n)}</button>`).join("");
}
function nextBlind(){
  const all = blindPool(), pool = all.filter(s => s.id !== blindSong?.id);
  $("#blindCover").classList.remove("gone");
  if (!all.length) { blindSong = null; $("#blindCount").textContent = "No unranked songs with videos left. “Find videos” on the Tier list tab matches more."; blind.stop(); return; }
  blindSong = (pool.length ? pool : all)[Math.floor(Math.random() * (pool.length || all.length))];
  $("#blindCount").textContent = `${all.length} unranked song${all.length === 1 ? "" : "s"} left`;
  dock.pause();
  blind.play(blindSong);
}
const reveal = s => `${s.title}${s.artist ? " by " + s.artist : ""} — ${s.anime} ${typeName(s)}`;
$("#blindTiers").onclick = e => { const b = e.target.closest("button"); if (!b || !blindSong) return;
  const s = blindSong; move(s.id, b.dataset.t); $("#blindMsg").textContent = `${reveal(s)} → ${b.dataset.t}`; nextBlind(); };
$("#blindReveal").onclick = () => { if (!blindSong) return; $("#blindCover").classList.add("gone"); $("#blindMsg").textContent = reveal(blindSong); };
$("#blindSkip").onclick = () => { $("#blindMsg").textContent = ""; nextBlind(); };

/* ---------- versus mode ---------- */
let pair = null;
function pickPair(){
  const s = L().songs.filter(x => filter === "all" || x.type === filter);
  if (s.length < 2) { pair = null; return; }
  const sorted = [...s].sort((a,b) => a.games - b.games || Math.random() - .5);
  const a = sorted[0]; let rest = s.filter(x => x.id !== a.id);
  rest.sort((x,y) => Math.abs(x.elo - a.elo) - Math.abs(y.elo - a.elo));   // close matchups are more useful
  const b = rest[Math.floor(Math.random() * Math.min(4, rest.length))];
  pair = Math.random() < .5 ? [a,b] : [b,a];
}
function vsCard(s, i){
  return `<div class="vsc">${thumb(s, `<button class="pb" data-play="${esc(s.id)}" aria-label="Play ${esc(s.title)}">${ICON_PLAY}</button>`)}
    <div class="meta"><b>${esc(s.title)}</b><small><span class="tag ${esc(s.type)}">${esc(s.type)}${esc(s.num)}</span>${esc(s.anime)}${s.artist ? " · " + esc(s.artist) : ""}</small></div>
    <button class="primary pick" data-w="${i}">This one</button></div>`;
}
function renderVersus(){
  if (!pair || !pair.every(p => findSong(p.id))) pickPair();
  $("#vsPair").innerHTML = pair ? vsCard(pair[0],0) + '<div class="or">VS</div>' + vsCard(pair[1],1) : '<p class="empty">Add at least two songs to this list first.</p>';
  const ranked = L().songs.filter(s => s.games).sort((a,b) => b.elo - a.elo);
  $("#vsRank").innerHTML = ranked.length ? ranked.map(s => `<li>${esc(s.title)} <small>(${esc(s.anime)} ${esc(s.type)}${esc(s.num)})</small><span>${Math.round(s.elo)} · ${s.games} picks</span></li>`).join("") : '<p class="hint">No picks yet.</p>';
}
$("#vsPair").onclick = e => {
  const p = e.target.closest("[data-play]"); if (p) return play(findSong(p.dataset.play));
  const w = e.target.closest("[data-w]"); if (!w || !pair) return;
  const [win, lose] = w.dataset.w === "0" ? pair : [pair[1], pair[0]];
  const exp = 1 / (1 + 10 ** ((lose.elo - win.elo) / 400)), k = 32;
  win.elo += k * (1 - exp); lose.elo -= k * (1 - exp); win.games++; lose.games++;
  commit(); pickPair(); renderVersus();
};
$("#vsSkip").onclick = () => { pickPair(); renderVersus(); };
$("#vsApply").onclick = async () => {
  const ranked = L().songs.filter(s => s.games).sort((a,b) => b.elo - a.elo);
  if (!ranked.length) return toast("Make some picks first");
  const tiers = L().tiers;
  const f = await ask("Apply scores to tiers?", `<p>This splits the ${ranked.length} songs you've picked into ${tiers.length} tiers by score, best on top. Songs you haven't picked stay where they are. Undo works if you don't like it.</p>`, "Apply");
  if (!f) return; snap();
  ranked.forEach((s, i) => { s.tier = tiers[Math.min(tiers.length - 1, Math.floor(i * tiers.length / ranked.length))].n; });
  commit(); toast("Tiers updated"); setView("tier");
};

/* ---------- views ---------- */
function setView(v){
  view = v; sel = null;
  document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === v));
  ["tier","blind","versus"].forEach(x => $("#v-" + x).hidden = x !== v);
  if (v !== "blind") blind.pause();
  renderAll();
  if (v === "blind" && !blindSong) nextBlind();
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) setView(b.dataset.v); };
function renderAll(){
  renderLists(); renderAcct();
  if (view === "tier") renderTier();
  if (view === "blind") { renderBlindTiers(); $("#blindCount").textContent = `${blindPool().length} unranked songs with videos`; }
  if (view === "versus") { pair = null; renderVersus(); }
  if (view !== "tier") { $("#sheet").classList.remove("on"); document.body.classList.remove("sheeton"); }
  matchMissing();
}
window.addEventListener("beforeunload", () => { if (dirty.size) flush(); });
renderAll();
})();
