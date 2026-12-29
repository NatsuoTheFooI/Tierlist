(() => {
"use strict";
const CFG = window.OPED_CONFIG || {};
const $ = s => document.querySelector(s);
const LKEY = "opedtier.v1", DKEY = "opedtier.drafts";
const DEFAULT_TIERS = [["S","#ff7f7f"],["A","#ffbf7f"],["B","#ffdf7f"],["C","#bfff7f"],["D","#7fbfff"],["F","#c59bff"]];

/* ---------- helpers ---------- */
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id" + Date.now() + Math.random().toString(16).slice(2));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const hue = s => [...String(s)].reduce((a,c)=>(a*31+c.charCodeAt(0))%360,7);
const initials = s => String(s).split(/\s+/).filter(Boolean).slice(0,2).map(w=>w[0]).join("").toUpperCase();
const typeName = s => (s.type === "ED" ? "Ending" : "Opening") + (s.num ? " " + s.num : "");
const toast = m => { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.h); toast.h = setTimeout(()=>t.classList.remove("on"), 2600); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
// at = AnimeThemes video: { v: video link, a: audio link, anime: anime slug, theme: theme slug (OP1), cover: cover image }
const mkSong = o => ({ id: uid(), title: "", anime: "", artist: "", type: "OP", num: "", yt: "", at: null, tier: "", ...o });
const newTiers = () => DEFAULT_TIERS.map(([n,c]) => ({n,c}));
const mkList = (name, songs=[]) => ({ id: uid(), name, tiers: newTiers(), songs });
const hasVideo = s => !!(s.at?.v || s.yt);
const cleanSong = s => ({ title: s.title, anime: s.anime, artist: s.artist || "", type: s.type, num: s.num || "", yt: s.yt || "", at: s.at || null });
// Official list categories. Each is numbered on its own and posts to its own Discord channels
// (the post-tierlist function uses the same channel names).
const KINDS = {
  op:   { label: "Opening lists", one: "opening list", tag: "OP",   channel: n => `tierlist-${n}` },
  ed:   { label: "Ending lists",  one: "ending list",  tag: "ED",   channel: n => `ending-tierlist-${n}` },
  show: { label: "Show lists",    one: "show list",    tag: "Show", channel: n => `show-tierlist-${n}` },
};
const KORDER = { op: 0, ed: 1, show: 2 };
const kindOf = t => KINDS[t?.kind] ? t.kind : "op";
const chan = t => KINDS[kindOf(t)].channel(t.num);
const tplPrefix = t => `${kindOf(t) === "op" ? "" : KINDS[kindOf(t)].tag + " "}#${t.num} · `;
// "Tierlist 1" stays as is; "Shonen bangers" becomes "Shonen bangers Tierlist".
const tplName = t => /tier\s*-?\s*list/i.test(t.name) ? t.name.trim() : `${t.name.trim()} Tierlist`;
const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
function thumb(s, extra = ""){
  const img = s.at?.cover || (s.yt ? `https://i.ytimg.com/vi/${s.yt}/mqdefault.jpg` : "");
  const st = img ? `background-image:url('${esc(img)}')` : `background:hsl(${hue(s.anime)} 55% 38%)`;
  return `<div class="thumb${s.at?.cover ? " art" : ""}" style="${st}">${img ? "" : esc(initials(s.anime))}${extra}</div>`;
}

/* ---------- state ---------- */
let store; try { store = JSON.parse(localStorage.getItem(LKEY)); } catch(e) {}
if (!store || !Array.isArray(store.lists)) store = { lists: [] };
if (!store.lists.find(l => l.id === store.cur)) store.cur = store.lists[0]?.id || null;
const VIEWS = ["lists", "tier", "party", "create"];
let view = VIEWS.includes(store.view) ? store.view : "lists", sel = null, hist = [];
const L = () => store.lists.find(l => l.id === store.cur);
const findSong = id => L()?.songs.find(s => s.id === id);

/* ---------- saving (local + cloud) ---------- */
let sb = null, user = null;
const dirty = new Set();
function saveLocal(){ try { localStorage.setItem(LKEY, JSON.stringify(store)); } catch(e) {} }
function commit(listId = store.cur){ saveLocal(); if (user && listId) { dirty.add(listId); clearTimeout(commit.t); commit.t = setTimeout(flush, 800); } }
async function flush(){
  if (!sb || !user) return;
  const ids = [...dirty]; dirty.clear();
  const rows = ids.map(id => store.lists.find(l => l.id === id)).filter(Boolean)
    .map(l => ({ id: l.id, user_id: user.id, owner_name: displayName(), name: l.name, data: l, template_id: l.tpl?.id || null, updated_at: new Date().toISOString() }));
  if (!rows.length) return;
  const { error } = await sb.from("tierlists").upsert(rows);
  if (error) { console.error(error); toast("Couldn't save to your account"); ids.forEach(i => dirty.add(i)); }
}
function snap(){ const l = L(); if (!l) return; hist.push(JSON.stringify(l)); if (hist.length > 60) hist.shift(); }

/* ---------- accounts (Supabase: email + password, with a username) ---------- */
let profile = null, isAdmin = false;   // profile = { username }; admins approve new tier list templates
const displayName = () => profile?.username || "";
const USERNAME_RE = /^[A-Za-z0-9_.-]{2,24}$/;
const siteUrl = () => location.origin + location.pathname;
function renderAcct(){
  const a = $("#acct");
  if (!sb) { a.innerHTML = '<small style="opacity:.85">Saving in this browser</small>'; return; }
  if (!user) { a.innerHTML = '<button id="login">Log in / Sign up</button>'; $("#login").onclick = () => authDialog("login"); return; }
  a.innerHTML = `<span class="who">${esc(displayName() || user.email)}</span><button id="logout">Log out</button>`;
  $("#logout").onclick = async () => { await flush(); await sb.auth.signOut(); };
}
// Makes sure someone is logged in with a username before doing something that needs it.
async function needAccount(what){
  if (!sb) { toast("Accounts aren't set up on this site yet"); return false; }
  if (!user) { toast(`Log in first to ${what}`); authDialog("login"); return false; }
  if (!profile) await loadProfile();
  return !!profile;
}
const usernameTaken = async name => {
  const { data } = await sb.from("profiles").select("id").eq("username_lower", name.toLowerCase()).maybeSingle();
  return !!data;
};
// One dialog for log in, sign up and forgot password. Reopens with the error if something goes wrong.
async function authDialog(mode = "login", msg = "", vals = {}){
  const f = await ask(mode === "signup" ? "Create an account" : mode === "forgot" ? "Reset your password" : "Log in", `
    ${msg ? `<p class="err">${esc(msg)}</p>` : ""}
    ${mode === "signup" ? `<label>Username <small class="hint">(shows on your Discord posts)</small><input name="username" required maxlength="24" autocomplete="username" value="${esc(vals.username)}" placeholder="natsu"></label>` : ""}
    <label>Email<input name="email" type="email" required autocomplete="email" value="${esc(vals.email)}"></label>
    ${mode !== "forgot" ? `<label>Password<input name="password" type="password" required minlength="6" autocomplete="${mode === "signup" ? "new-password" : "current-password"}"></label>` : ""}
    <p class="hint authswitch">${mode === "login"
      ? '<button type="button" class="link" data-mode="signup">Need an account? Sign up</button> · <button type="button" class="link" data-mode="forgot">Forgot password?</button>'
      : '<button type="button" class="link" data-mode="login">Back to log in</button>'}</p>`,
    mode === "signup" ? "Sign up" : mode === "forgot" ? "Send reset link" : "Log in");
  if (!f) { const next = $("#dlg").dataset.next; delete $("#dlg").dataset.next; if (next) authDialog(next, "", vals); return; }
  const email = f.get("email").trim(), password = f.get("password"), username = (f.get("username") || "").trim();
  const again = m => authDialog(mode, m, { email, username });
  if (mode === "login") {
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return again(error.message === "Invalid login credentials" ? "Wrong email or password." : error.message);
    toast("Logged in");
  } else if (mode === "signup") {
    if (!USERNAME_RE.test(username)) return again("Usernames are 2–24 letters, numbers, dots, dashes or underscores.");
    if (await usernameTaken(username)) return again(`“${username}” is taken. Try another.`);
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { username }, emailRedirectTo: siteUrl() } });
    if (error) return again(/database error/i.test(error.message) ? `“${username}” was just taken. Try another.` : error.message);
    toast(data.session ? `Welcome, ${username}!` : "Almost done: check your email for the confirmation link.");
  } else {
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() });
    if (error) return again(error.message);
    toast("If that email has an account, a reset link is on its way.");
  }
}
// Buttons inside dialogs: switching log in / sign up / forgot, and menu choices.
$("#dlgBody").addEventListener("click", e => {
  const m = e.target.closest("[data-mode]");
  if (m) { $("#dlg").dataset.next = m.dataset.mode; $("#dlg").close(); return; }
  const d = e.target.closest("[data-do]");
  if (d) { $("#dlgDo").value = d.dataset.do; $("#dlg").close("ok"); }
});
let profileLoading = null;
function loadProfile(){ return profileLoading ||= loadProfileNow().finally(() => { profileLoading = null; }); }
async function loadProfileNow(){
  const { data } = await sb.from("profiles").select("username").eq("id", user.id).maybeSingle();
  profile = data;
  while (!profile) {   // accounts made before usernames existed, or if the sign-up username clashed
    const f = await ask("Pick a username", `<p class="hint">It shows on your Discord posts.</p><label>Username<input name="username" required maxlength="24"></label>`, "Save");
    if (!f) break;
    const username = f.get("username").trim();
    if (!USERNAME_RE.test(username)) { toast("2–24 letters, numbers, dots, dashes or underscores"); continue; }
    const { error } = await sb.from("profiles").insert({ id: user.id, username });
    if (error) { toast(error.code === "23505" ? "That username is taken" : "Couldn't save it"); continue; }
    profile = { username };
  }
  const { data: adm } = await sb.from("admins").select("user_id").eq("user_id", user.id).maybeSingle();
  isAdmin = !!adm;
  renderAcct();
  if (view === "lists") loadTemplates();
  if (view === "create") renderBuilder();
  if (view === "party") enterParty();
}
async function newPassword(){
  const f = await ask("Set a new password", `<label>New password<input name="password" type="password" required minlength="6" autocomplete="new-password"></label>`, "Save");
  if (!f) return;
  const { error } = await sb.auth.updateUser({ password: f.get("password") });
  toast(error ? error.message : "Password changed");
}
async function loadCloud(){
  const { data, error } = await sb.from("tierlists").select("id,name,data").eq("user_id", user.id).order("updated_at", { ascending: false });
  if (error) { console.error(error); toast("Couldn't load your lists"); return; }
  if (!data.length) {
    if (store.lists.length) { store.lists.forEach(l => dirty.add(l.id)); await flush(); toast("Your lists are now saved to your account"); }
    return;
  }
  store.lists = data.map(r => ({ ...r.data, id: r.id, name: r.name }));
  if (!store.lists.find(l => l.id === store.cur)) store.cur = store.lists[0].id;
  syncToTemplates();   // the saved copy may be from before an admin edited its list
  saveLocal(); renderAll();
}
if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase) {
  sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
  sb.auth.onAuthStateChange((ev, session) => {
    const was = user?.id; user = session?.user || null;
    if (!user) {
      profile = null; isAdmin = false;
      if (was) setTimeout(() => { closeParty(false); if (view === "lists") loadTemplates(); if (view === "party") renderParty(); });
    }
    renderAcct();
    // Supabase calls must not be awaited inside this callback, so run them right after it.
    if (user && user.id !== was) setTimeout(() => { loadProfile(); loadCloud(); });
    if (ev === "PASSWORD_RECOVERY") setTimeout(newPassword);
  });
}

/* ---------- AnimeThemes (animethemes.moe) ---------- */
const AT_API = "https://graphql.animethemes.moe/";
const AT_FRAGS = `
fragment T on AnimeTheme { type slug song { title { romaji native } performances { alias artist { name { main } } } }
  animethemeentries { version nsfw spoiler videos { nodes { link priority audio { link } } } } }
fragment A on Anime { slug title { romaji english } images(facet: LARGE_COVER) { nodes { link } } }`;
async function atQuery(q, variables){
  // send only the fragments this query uses (GraphQL rejects unused ones)
  const frags = AT_FRAGS.split(/(?=fragment )/).filter(f => { const m = f.match(/^fragment (\w+)/); return m && q.includes("..." + m[1]); }).join("");
  const r = await fetch(AT_API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: frags + q, variables }) });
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

// How well a theme fits a song (for older lists whose songs don't have a video yet).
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
// loud = started from the "More" menu: retry earlier misses and show progress.
let matcher = null, renderLater = false;
async function matchMissing(loud = false){
  const start = L(); if (!start) return;
  if (loud) start.songs.forEach(s => { if (!s.at?.v) delete s.atMiss; });
  if (matcher) { if (loud) matcher.loud = true; return; }
  if (!start.songs.some(s => !s.at?.v && !s.atMiss)) return;
  const m = matcher = { loud, found: 0, tried: 0, failed: false };
  for (;;) {
    const list = L(), todo = list ? list.songs.filter(x => !x.at?.v && !x.atMiss) : [];
    if (!todo.length) break;
    if (m.loud) toast(`Matching on AnimeThemes… ${todo.length} to go`);
    const r = await autoMatch(todo[0]);
    if (r === null) { m.failed = true; break; }
    m.tried++; if (r) m.found++;
    commit(list.id);
    if (L() === list) softRender();
    await sleep(700);   // stay under AnimeThemes' 90 requests a minute
  }
  matcher = null;
  if (m.failed) toast("Couldn't reach AnimeThemes. Try “Find missing videos” again in a bit.");
  else if (m.loud) toast(m.found === m.tried ? `Found all ${m.found}` : `Found ${m.found} of ${m.tried}. For the rest, select a song and use “Pick video”.`);
}
// Re-render without yanking a card out from under a drag in progress.
function softRender(){
  if (dragId) { renderLater = true; return; }
  if (view === "tier") renderTier();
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
let ytReady = !!(window.YT && window.YT.Player);
const prevReady = window.onYouTubeIframeAPIReady;
window.onYouTubeIframeAPIReady = () => { ytReady = true; prevReady && prevReady(); };
function mkPlayer(videoSel, ytSel, ytVars){
  const v = $(videoSel), box = ytSel && $(ytSel); let yt = null;
  const p = {
    song: null, video: v,
    play(s, from = 0){
      p.song = s;
      if (s.at?.v) {
        yt?.stopVideo?.(); if (box) box.hidden = true; v.hidden = false;
        if (v.getAttribute("src") !== s.at.v) v.src = s.at.v;
        v.currentTime = from;
        v.play().catch(e => { if (e.name === "NotAllowedError") toast("Your browser blocked autoplay. Press play on the video."); });
        return true;
      }
      if (s.yt && box) {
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
// Three players: the big "theater" (unranked songs and previews), the one inside a ranked card on the board, and party mode's.
const theater = mkPlayer("#thVideo", "#thYT", { autoplay: 1, playsinline: 1, rel: 0 });
const inline = mkPlayer("#inlineVideo", null);
const partyP = mkPlayer("#pVideo", "#pYT", { autoplay: 1, playsinline: 1, rel: 0 });
const isRanked = s => { const l = L(); return !!l && !!s.tier && l.tiers.some(t => t.n === s.tier); };

async function play(s, { theaterOnly = false } = {}){
  if (!s) return;
  if (!hasVideo(s)) {
    toast("Looking it up on AnimeThemes…");
    const r = await autoMatch(s); commit();
    if (r) softRender();
    else { toast(r === null ? "Couldn't reach AnimeThemes. Try again in a bit." : "Couldn't find it. Select the song and use “Pick video”."); return; }
  }
  if (!theaterOnly && view === "tier" && findSong(s.id) && isRanked(s) && s.at?.v) playInline(s);
  else openTheater(s);
}

/* theater: a big player over the page, with tier buttons when the song is still unranked */
function openTheater(s){
  stopInline(); partyP.pause();
  const canRank = view === "tier" && !!findSong(s.id) && !isRanked(s);
  $("#thTitle").textContent = s.title;
  $("#thSub").textContent = `${s.anime} · ${typeName(s)}${s.artist ? " · " + s.artist : ""}`;
  $("#thRank").innerHTML = canRank ? '<span>Rank it:</span>' + L().tiers.map(t => `<button data-t="${esc(t.n)}" style="background:${esc(t.c)}">${esc(t.n)}</button>`).join("") : "";
  if (!$("#theater").open) $("#theater").showModal();
  theater.play(s);
}
$("#theater").addEventListener("close", () => theater.stop());
$("#thClose").onclick = () => $("#theater").close();
$("#theater").onclick = e => { if (e.target === $("#theater")) $("#theater").close(); };   // click outside the player
$("#thRank").onclick = e => {
  const b = e.target.closest("[data-t]"), s = theater.song; if (!b || !s) return;
  const t = theater.video.currentTime, wasAT = !theater.video.hidden;
  $("#theater").close();
  move(s.id, b.dataset.t); sel = null; renderTier();
  toast(`${s.title} → ${b.dataset.t}`);
  if (wasAT && s.at?.v) playInline(s, t);   // keep playing, now in its spot on the board
};

/* inline: the video takes the place of the card's thumbnail on the board */
let inlineId = null;
function playInline(s, from = 0){
  if ($("#theater").open) $("#theater").close();
  inlineId = s.id; inline.play(s, from); renderTier();
  document.querySelector(`.card[data-id="${CSS.escape(s.id)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function stopInline(){
  if (!inlineId) return;
  inlineId = null; inline.stop(); inline.video.hidden = true; document.body.appendChild(inline.video);
  document.querySelector(".card.playing")?.classList.remove("playing");
}
// Called after every board render: move the one video element into the playing card.
// Moving it in the same task keeps it playing without a hiccup.
function mountInline(){
  if (!inlineId) return;
  const th = document.querySelector(`.card[data-id="${CSS.escape(inlineId)}"] .thumb`);
  if (!th) return stopInline();   // song was removed or the list changed
  th.appendChild(inline.video);
  th.insertAdjacentHTML("beforeend", '<button class="inlx" aria-label="Stop video">✕</button>');
}

/* ---------- dialog helper ---------- */
function ask(title, body, okText = "OK"){
  return new Promise(res => {
    const d = $("#dlg"); $("#dlgTitle").textContent = title; $("#dlgBody").innerHTML = body; $("#dlgOk").textContent = okText;
    $("#dlgOk").hidden = $("#dlgOk").disabled = !okText;   // disabled too, so Enter can't press a hidden OK
    d.returnValue = ""; d.showModal();
    d.querySelector("input:not([type=hidden]):not([type=checkbox]),textarea,select")?.focus();
    d.addEventListener("close", () => res(d.returnValue === "ok" ? new FormData($("#dlgForm")) : null), { once: true });
  });
}
// A dialog of big choice buttons. Resolves to the chosen value, or null.
async function menu(title, items){
  const f = await ask(title, `<input type="hidden" name="do" id="dlgDo"><div class="menu">${items.map(i =>
    `<button type="button" data-do="${esc(i.v)}"${i.danger ? ' class="danger"' : ""}>${esc(i.label)}<small>${esc(i.sub || "")}</small></button>`).join("")}</div>`, "");
  return f ? f.get("do") : null;
}

/* ---------- post to Discord ---------- */
const FN = "post-tierlist";
const fnUrl = q => `${CFG.SUPABASE_URL.replace(/\/$/, "")}/functions/v1/${FN}${q}`;
async function authHeaders(){
  const { data } = await sb.auth.getSession();
  return { Authorization: `Bearer ${data.session?.access_token}`, apikey: CFG.SUPABASE_ANON_KEY };
}
// Cover images can't be drawn into a picture straight from AnimeThemes (their image host doesn't allow it),
// so they're fetched through our Supabase function, which passes them along.
async function loadCover(url, headers){
  try {
    const r = await fetch(fnUrl("?cover=" + encodeURIComponent(url)), { headers });
    if (!r.ok) return null;
    return await createImageBitmap(await r.blob());
  } catch(e) { return null; }
}
const fitText = (ctx, text, w) => { if (ctx.measureText(text).width <= w) return text;
  while (text.length > 1 && ctx.measureText(text + "…").width > w) text = text.slice(0, -1); return text + "…"; };
async function renderImage(list, title){
  const W = 1400, PAD = 24, LAB = 120, TW = 124, TH = 176, CH = 124, GAP = 8;
  const perRow = Math.floor((W - PAD * 2 - LAB - GAP) / (TW + GAP));
  const rows = list.tiers.map(t => ({ t, songs: list.songs.filter(s => s.tier === t.n) }));
  const rowH = r => Math.max(1, Math.ceil(r.songs.length / perRow)) * (TH + GAP) + GAP;
  const H = PAD + 64 + rows.reduce((a, r) => a + rowH(r) + 6, 0) + 34;
  const headers = await authHeaders();
  const urls = [...new Set(list.songs.filter(s => s.tier && s.at?.cover).map(s => s.at.cover))];
  const covers = new Map();
  for (let i = 0; i < urls.length; i += 6)   // a few at a time
    await Promise.all(urls.slice(i, i + 6).map(async u => covers.set(u, await loadCover(u, headers))));
  await Promise.all(['400 40px "Dela Gothic One"', '700 14px Inter', '400 12px Inter'].map(f => document.fonts.load(f).catch(() => {})));

  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = "#0c0a0f"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#f1edf4"; g.font = '400 40px "Dela Gothic One", sans-serif'; g.textBaseline = "top";
  g.fillText(fitText(g, title, W - PAD * 2), PAD, PAD);
  let y = PAD + 64;
  for (const r of rows) {
    const h = rowH(r);
    g.fillStyle = "#16131a"; g.fillRect(PAD, y, W - PAD * 2, h);
    g.fillStyle = r.t.c; g.fillRect(PAD, y, LAB, h);
    g.fillStyle = "#17131a"; g.font = '400 34px "Dela Gothic One", sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(fitText(g, r.t.n, LAB - 12), PAD + LAB / 2, y + h / 2);
    g.textAlign = "left"; g.textBaseline = "top";
    r.songs.forEach((s, i) => {
      const x = PAD + LAB + GAP + (i % perRow) * (TW + GAP), ty = y + GAP + Math.floor(i / perRow) * (TH + GAP);
      g.fillStyle = "#1d1922"; g.fillRect(x, ty, TW, TH);
      const img = s.at?.cover && covers.get(s.at.cover);
      if (img) {   // crop the portrait cover to fill the tile, keeping the top (where faces usually are)
        const sc = Math.max(TW / img.width, CH / img.height), sw = TW / sc, sh = CH / sc;
        g.drawImage(img, (img.width - sw) / 2, (img.height - sh) * .2, sw, sh, x, ty, TW, CH);
      } else {
        g.fillStyle = `hsl(${hue(s.anime)} 55% 38%)`; g.fillRect(x, ty, TW, CH);
        g.fillStyle = "#fff"; g.font = '400 30px "Dela Gothic One", sans-serif'; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(initials(s.anime), x + TW / 2, ty + CH / 2); g.textAlign = "left"; g.textBaseline = "top";
      }
      const tag = s.type + s.num;
      g.font = "700 11px Inter, sans-serif"; const tw = g.measureText(tag).width + 8;
      g.fillStyle = s.type === "ED" ? "#ff4d3a" : "#f1edf4"; g.fillRect(x + 4, ty + 4, tw, 16);
      g.fillStyle = s.type === "ED" ? "#fff" : "#17131a"; g.fillText(tag, x + 8, ty + 6);
      g.fillStyle = "#f1edf4"; g.font = "700 14px Inter, sans-serif"; g.fillText(fitText(g, s.title, TW - 10), x + 5, ty + CH + 6);
      g.fillStyle = "#9a91a1"; g.font = "400 12px Inter, sans-serif"; g.fillText(fitText(g, s.anime, TW - 10), x + 5, ty + CH + 26);
    });
    y += h + 6;
  }
  g.fillStyle = "#9a91a1"; g.font = "400 13px Inter, sans-serif";
  g.fillText(`${new Date().toLocaleDateString()} · videos from animethemes.moe`, PAD, H - 26);
  return new Promise(res => c.toBlob(res, "image/png"));
}
// Send one post through the post-tierlist function. fields: { list_id } for your own ranking, { party_id, player } for a party list.
async function callFn(fields, blob){
  const body = new FormData();
  Object.entries(fields).forEach(([k, v]) => body.append(k, v));
  if (blob) body.append("image", blob, "tierlist.png");
  try {
    const r = await fetch(fnUrl(""), { method: "POST", headers: await authHeaders(), body });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, ...j };
    return { ok: false, error: j.error || (r.status === 404 ? "Discord posting isn't set up yet" : `Couldn't reach Discord (${r.status})`) };
  } catch(e) { console.error(e); return { ok: false, error: "Couldn't reach the posting service. Is the post-tierlist function deployed?" }; }
}
const sendPost = (fields, blob) => callFn(fields, blob);
// Admins: the bot makes the category for each kind of list, any missing #tierlist-N channels,
// and sorts each list's channel into its category in number order.
const syncChannels = () => callFn({ action: "sync" });
const syncSummary = r => {
  const bits = [];
  if (r.created?.length) bits.push(`made ${r.created.map(c => "#" + c).join(", ")}`);
  if (r.moved) bits.push(`moved ${plural(r.moved, "channel")} into the categories`);
  return bits.length ? bits.join(" and ") : "everything was already in place";
};
$("#postBtn").onclick = async () => {
  const l = L(); if (!l) return;
  if (!l.tpl) return ask("Only official lists post to Discord", `<p>Each official list posts to its own channel, like <b>#tierlist-1</b>. This is your own list, so it stays here.</p>
    <p class="hint">To make it official, rebuild it with “Create a list” and suggest it.</p>`, "");
  if (!await needAccount("post to Discord")) return;
  const rankedN = l.songs.filter(isRanked).length, left = l.songs.length - rankedN;
  if (!rankedN) return toast("Rank some songs first");
  const title = `${profile.username}'s ${tplName(l)}`;
  toast("Making the picture…");
  const blob = await renderImage(l, title);
  if (!blob) return toast("Couldn't make the picture");
  const src = URL.createObjectURL(blob);
  const f = await ask("Post to Discord?", `
    <p>This posts <b>“${esc(title)}”</b> in <b>#${esc(chan(l.tpl))}</b> with this picture:</p>
    <img class="postprev" src="${src}" alt="Preview of the tier list picture">
    ${left ? `<p class="hint">${plural(left, "song")} ${left === 1 ? "is" : "are"} still unranked and won't be in the post.</p>` : ""}`, "Post");
  URL.revokeObjectURL(src);
  if (!f) return;
  toast("Posting…");
  dirty.add(l.id); clearTimeout(commit.t); await flush();   // the function reads the list from your account, so save it first
  const r = await sendPost({ list_id: l.id }, blob);
  toast(r.ok ? `Posted in #${r.channel || chan(l.tpl)}!` : r.error);
};

/* ---------- official tier lists (templates) ---------- */
// An official list is a numbered set of songs everyone ranks. Anyone logged in can suggest one; an admin approves it.
// They come in three categories (KINDS, near the top): opening lists, ending lists and show lists.
let templates = [], tplKind = "op", tplLoaded = false;
const KIND_HINT = {
  op: "Numbered sets of openings that everyone ranks. Finished rankings post to #tierlist-1, #tierlist-2 and so on.",
  ed: "The same idea for endings. Finished rankings post to #ending-tierlist-1, #ending-tierlist-2 and so on.",
  show: "Every opening and ending from one show. Finished rankings post to #show-tierlist-1, #show-tierlist-2 and so on.",
};
const officialTpls = () => templates.filter(t => t.status === "official")
  .sort((a, b) => KORDER[kindOf(a)] - KORDER[kindOf(b)] || a.num - b.num);
async function loadTemplates(){
  if (!sb) { $("#tplOfficial").innerHTML = '<p class="hint">Official lists need accounts to be set up (see the README).</p>'; return; }
  const { data, error } = await sb.from("templates").select("id,kind,num,name,songs,status,created_by,created_by_name,created_at")
    .order("num", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true });
  if (error) { console.error(error); $("#tplOfficial").innerHTML = '<p class="hint">Couldn\'t load the official lists. Try again in a bit.</p>'; return; }
  templates = data; tplLoaded = true;
  syncToTemplates();
  renderTemplates();
  if (view === "party" && !party) renderLobby();
}
// Keep rankings in step with their official list: name, number, and songs (after an admin edits it).
function syncToTemplates(){
  if (!tplLoaded) return;
  let changed = false, checked = false;
  store.lists.forEach(l => { const t = l.tpl && templates.find(x => x.id === l.tpl.id && x.status === "official"); if (!t) return;
    let ch = false;
    if (l.tpl.num !== t.num || l.name !== t.name || kindOf(l.tpl) !== kindOf(t)) { l.tpl.num = t.num; l.tpl.kind = kindOf(t); l.name = t.name; ch = true; }
    const sig = songsSig(t.songs);   // a fingerprint of the list's songs, so rankings are only re-checked after an edit
    if (l.tpl.sig !== sig) { if (mergeSongs(l, t.songs)) ch = true; l.tpl.sig = sig; checked = true; }
    if (ch) { changed = true; commit(l.id); } });
  if (changed) { sel = null; hist = []; if (view === "tier") renderTier(); }
  if (changed || checked) saveLocal();
}
// The same song in two copies of a list: same AnimeThemes video, or else the same anime, OP/ED number and title.
const songKey = s => `${norm(s.anime)}|${s.type}${s.num || ""}|${norm(s.title)}`;
const sameSong = (a, b) => (atKey(a) && atKey(a) === atKey(b)) || songKey(a) === songKey(b);
const songsSig = songs => { const str = JSON.stringify(songs.map(cleanSong)); let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return h; };
// Bring a ranking's songs in line with its official list: keep the tier of songs still in it,
// add new ones unranked, drop removed ones. Returns true if anything changed.
function mergeSongs(l, tplSongs){
  const todo = [...tplSongs], next = [];
  for (const s of l.songs) {   // keep the person's own order (it's their order within each tier)
    const i = todo.findIndex(ts => sameSong(s, ts)); if (i < 0) continue;
    const [ts] = todo.splice(i, 1);
    next.push({ ...s, ...cleanSong(ts), at: ts.at || s.at, yt: ts.yt || s.yt });   // keep a video found for this song if the list has none
  }
  todo.forEach(ts => next.push(mkSong({ ...cleanSong(ts), id: uid() })));   // new songs, unranked
  const same = next.length === l.songs.length &&
    next.every((s, i) => s.id === l.songs[i].id && JSON.stringify(cleanSong(s)) === JSON.stringify(cleanSong(l.songs[i])));
  l.songs = next;
  return !same;
}
function tplArt(t){
  const covers = [...new Set(t.songs.map(s => s.at?.cover).filter(Boolean))].slice(0, 4);
  return `<div class="tplart">${covers.map(c => `<i style="background-image:url('${esc(c)}')"></i>`).join("")}</div>`;
}
function tplRow(t, actions, withKind){
  const opCount = t.songs.filter(s => s.type !== "ED").length, edCount = t.songs.length - opCount;
  return `<div class="tplrow">${t.num != null ? `<div class="tplnum">#${esc(t.num)}</div>` : ""}${tplArt(t)}
    <div class="meta"><b>${withKind ? `<span class="kindtag">${esc(KINDS[kindOf(t)].tag)}</span>` : ""}${esc(t.name)}</b><small>${t.songs.length} songs (${opCount} OP, ${edCount} ED)${t.created_by_name ? " · suggested by " + esc(t.created_by_name) : ""}</small>
      <details><summary>Songs</summary><ol>${t.songs.map(s => `<li>${esc(s.title)} <small>(${esc(s.anime)} ${esc(s.type)}${esc(s.num)})</small></li>`).join("")}</ol></details></div>
    <div class="tplbtns">${actions}</div></div>`;
}
const isRankedIn = l => { const names = new Set(l.tiers.map(t => t.n)); return s => !!s.tier && names.has(s.tier); };
function renderTemplates(){
  const off = officialTpls();
  document.querySelectorAll("#tplKinds button").forEach(b => {
    const k = b.dataset.kind;
    b.setAttribute("aria-pressed", k === tplKind);
    b.innerHTML = `${esc(KINDS[k].label)}<span class="count">${off.filter(t => kindOf(t) === k).length}</span>`;
  });
  const K = KINDS[tplKind], shown = off.filter(t => kindOf(t) === tplKind);
  $("#tplKindHint").textContent = KIND_HINT[tplKind];
  $("#suggestBtn").textContent = tplKind === "show" ? "Make a show list" : `Suggest a new ${K.one}`;
  if (!tplLoaded) return;
  $("#tplOfficial").innerHTML = shown.length ? shown.map(t => {
    const mine = store.lists.find(l => l.tpl?.id === t.id), done = mine && mine.songs.length && mine.songs.every(isRankedIn(mine));
    return tplRow(t, `<button class="primary" data-rank="${esc(t.id)}">${mine ? (done ? "Open my ranking ✓" : "Continue ranking") : "Rank it"}</button>
      <button data-party="${esc(t.id)}" title="Rank it together: one screen, everyone gets a tier for each song">Party</button>
      ${isAdmin ? `<button data-edit="${esc(t.id)}" title="Admins: change its name, songs or who suggested it">Edit</button>` : ""}`);
  }).join("") : `<p class="hint">No ${esc(K.label.toLowerCase())} yet.${tplKind === "show" ? " Make the first one with the button above." : ""}</p>`;
  $("#syncBtn").hidden = !isAdmin;
  const pending = isAdmin ? templates.filter(t => t.status === "pending") : [];
  $("#tplAdminWrap").hidden = !pending.length;
  $("#tplPending").innerHTML = pending.map(t => tplRow(t, `<button class="primary" data-approve="${esc(t.id)}">Approve</button><button data-reject="${esc(t.id)}">Reject</button>`, true)).join("");
  const mine = user ? templates.filter(t => t.status !== "official" && t.created_by === user.id) : [];
  $("#tplMineWrap").hidden = !mine.length;
  $("#tplMine").innerHTML = mine.map(t => tplRow(t, `<span class="badge ${t.status}">${t.status === "pending" ? "Waiting for approval" : "Not approved"}</span><button data-del="${esc(t.id)}">Delete</button>`, true)).join("");
}
$("#tplKinds").onclick = e => { const b = e.target.closest("button[data-kind]"); if (b) { tplKind = b.dataset.kind; renderTemplates(); } };
$("#suggestBtn").onclick = () => { drafts.kind = tplKind; saveDrafts(); setView("create"); };
function rankTemplate(t){
  let l = store.lists.find(x => x.tpl?.id === t.id);
  if (!l) {
    l = mkList(t.name, t.songs.map(s => mkSong({ ...cleanSong(s), id: uid() })));
    l.tpl = { id: t.id, num: t.num, kind: kindOf(t) };
    store.lists.unshift(l); commit(l.id);
  }
  store.cur = l.id; hist = []; saveLocal(); setView("tier");
}
async function submitTemplate(kind, name, songs){
  const { error } = await sb.from("templates").insert({ kind, name, songs: songs.map(cleanSong), created_by_name: profile.username });
  if (error) { console.error(error); toast("Couldn't send the suggestion"); return false; }
  tplKind = kind;
  toast(isAdmin ? "Added. Approve it under “Waiting for your approval” to make it official." : "Sent! It shows up as official once an admin approves it.");
  return true;
}
$("#v-lists").addEventListener("click", async e => {
  const b = e.target.closest("[data-rank],[data-party],[data-edit],[data-approve],[data-reject],[data-del]"); if (!b) return;
  const id = b.dataset.rank || b.dataset.party || b.dataset.edit || b.dataset.approve || b.dataset.reject || b.dataset.del, t = templates.find(x => x.id === id); if (!t) return;
  if (b.dataset.rank) return rankTemplate(t);
  if (b.dataset.edit) return startEdit(t);
  if (b.dataset.party) return hostParty(t);
  if (b.dataset.del) {
    if (!await ask("Delete this suggestion?", `<p>“${esc(t.name)}” will be gone.</p>`, "Delete")) return;
    const { error } = await sb.from("templates").delete().eq("id", t.id);
    toast(error ? "Couldn't delete it" : "Deleted"); return loadTemplates();
  }
  if (b.dataset.reject) {
    const { error } = await sb.from("templates").update({ status: "rejected" }).eq("id", t.id);
    toast(error ? "Couldn't reject it" : "Rejected"); return loadTemplates();
  }
  await loadTemplates();   // get the latest numbers before picking the next one
  // each category has its own numbers
  const next = k => Math.max(0, ...templates.filter(x => x.status === "official" && kindOf(x) === k).map(x => x.num)) + 1;
  const f = await ask(`Approve “${t.name}”?`, `
    <label>Becomes<select name="kind">${Object.entries(KINDS).map(([k, K]) =>
      `<option value="${k}"${k === kindOf(t) ? " selected" : ""}>${esc(K.one)} #${next(k)} (posts in #${esc(K.channel(next(k)))})</option>`).join("")}</select></label>
    <p class="hint">The bot makes that channel in Discord.</p>
    <label>Name<input name="name" required maxlength="80" value="${esc(t.name)}"></label>`, "Approve");
  if (!f) return;
  const kind = KINDS[f.get("kind")] ? f.get("kind") : kindOf(t), num = next(kind);
  const { error } = await sb.from("templates").update({ status: "official", kind, num, name: f.get("name").trim(), approved_at: new Date().toISOString() }).eq("id", t.id);
  if (error) { toast(error.code === "23505" ? "That number was just taken. Try again." : "Couldn't approve it"); return loadTemplates(); }
  tplKind = kind;
  loadTemplates();
  toast(`Approved as ${KINDS[kind].one} #${num}. Making its Discord channel…`);
  const r = await syncChannels();
  toast(r.ok ? `Approved as ${KINDS[kind].one} #${num}. Discord: ${syncSummary(r)}.` : `Approved, but the Discord channel wasn't made: ${r.error}`);
});
$("#syncBtn").onclick = async () => {
  if (!await ask("Set up the Discord channels?", `
    <p>The bot will:</p>
    <ul><li>make the categories <b>Opening Tierlists</b>, <b>Ending Tierlists</b> and <b>Show Tierlists</b> if they're missing</li>
      <li>make a channel for every official list that doesn't have one yet</li>
      <li>move each list's channel (like <b>#tierlist-1</b>) into its category, in number order</li></ul>
    <p class="hint">Messages and channel permissions stay as they are. Other channels aren't touched.</p>`, "Set up")) return;
  toast("Setting up the channels…");
  const r = await syncChannels();
  toast(r.ok ? `Done: ${syncSummary(r)}.` : r.error);
};

/* ---------- create a list (the builder) ---------- */
// One draft per category, kept in this browser until it's suggested or cleared.
let drafts; try { drafts = JSON.parse(localStorage.getItem(DKEY)); } catch(e) {}
const emptyDraft = k => k === "show" ? { name: "", slug: "", groups: [] } : { name: "", songs: [] };
drafts = { kind: "op", op: emptyDraft("op"), ed: emptyDraft("ed"), show: emptyDraft("show"), ...(drafts || {}) };
if (!KINDS[drafts.kind]) drafts.kind = "op";
const saveDrafts = () => { try { localStorage.setItem(DKEY, JSON.stringify(drafts)); } catch(e) {} };
// drafts.edit = { id, kind, num, name, by, songs } while an admin edits an official list (any kind is a plain song list then)
const editing = () => !!drafts.edit;
const bMode = () => editing() ? "edit" : drafts.kind;   // "op" | "ed" | "show" | "edit"
const D = () => drafts.edit || drafts[drafts.kind];
const draftSongs = () => bMode() === "show" ? D().groups.flatMap(g => g.rows.filter(r => r.on).map(r => r.s)) : D().songs;
// which song types the search shows: openings, endings, or both (when editing a show list)
const bWant = () => { const k = editing() ? drafts.edit.kind : drafts.kind; return k === "ed" ? ["ED"] : k === "show" ? ["OP", "ED"] : ["OP"]; };
let bRes = { kind: "", themes: [], shows: [] };
const B_HINT = {
  op: "Search AnimeThemes and add openings. When it's ready, suggest it as an official opening list or just rank it yourself.",
  ed: "Search AnimeThemes and add endings. When it's ready, suggest it as an official ending list or just rank it yourself.",
  show: "Search for a show and pick it. You get every opening and ending from all its seasons. Movies, OVAs, specials, spin-offs, alternate versions and repeats start unticked.",
};
function renderBuilder(){
  const k = bMode(), d = D(), ed = drafts.edit;
  document.querySelectorAll("#bKinds button").forEach(b => b.setAttribute("aria-pressed", b.dataset.kind === k));
  $("#bKinds").hidden = !!ed;
  $("#bTitle").textContent = ed ? `Editing ${KINDS[ed.kind].one} #${ed.num}` : "Create a list";
  $("#bHint").textContent = ed
    ? "Add or remove songs, rename it, or change who suggested it. Saving changes it for everyone: rankings keep the tiers people already gave, added songs show up unranked and removed songs disappear."
    : B_HINT[k];
  $("#bByWrap").hidden = !ed; $("#bMine").hidden = !!ed;
  $("#bClear").textContent = ed ? "Stop editing" : "Clear";
  if (ed && document.activeElement !== $("#bBy")) $("#bBy").value = ed.by;
  const want = bWant(), what = want.length > 1 ? "openings and endings" : want[0] === "ED" ? "endings" : "openings";
  $("#bQ").placeholder = k === "show" ? "Show name, like Attack on Titan" : `Search ${what}: song, anime or artist`;
  if (document.activeElement !== $("#bName")) $("#bName").value = d.name;
  $("#bName").placeholder = k === "show" ? "Picked show's name" : k === "ed" ? "Ending Tierlist 3" : "Tierlist 37";
  if (k === "show") {
    $("#bSongs").innerHTML = d.groups.length ? d.groups.map((g, gi) => `<fieldset><legend>${esc(g.title)} <small>${esc(g.sub)}</small></legend>${g.rows.map((r, ri) =>
      `<label><input type="checkbox" data-g="${gi}" data-r="${ri}"${r.on ? " checked" : ""}>
        <span>${esc(r.tag)}${r.group ? ` <small>(${esc(r.group)})</small>` : ""} · <b>${esc(r.s.title)}</b> <small>${esc(r.s.artist)}</small></span></label>`).join("")}</fieldset>`).join("")
      : '<p class="empty">Search for a show on the left and pick it.</p>';
  } else {
    $("#bSongs").innerHTML = d.songs.length ? d.songs.map((s, i) => `<div class="bsong">${thumb(s)}
      <div class="meta"><b>${esc(s.title)}</b><small><span class="tag ${esc(s.type)}">${esc(s.type)}${esc(s.num)}</span>${esc(s.anime)}</small></div>
      <button type="button" class="atplay" data-bprev="${i}" aria-label="Play ${esc(s.title)}">${ICON_PLAY}</button>
      <button type="button" class="bx" data-bdel="${i}" aria-label="Remove ${esc(s.title)}">✕</button></div>`).join("")
      : `<p class="empty">No songs yet. Search on the left and press Add.</p>`;
  }
  renderBCount(); renderBRes();
}
function renderBCount(){
  const n = draftSongs().length;
  $("#bCount").textContent = plural(n, "song");
  $("#bSuggest").textContent = editing() ? "Save changes" : isAdmin ? "Add as official list" : "Suggest as official list";
  $("#bSuggest").disabled = $("#bMine").disabled = n < 2;
}
function renderBRes(){
  if (bRes.kind !== bMode()) { $("#bRes").innerHTML = ""; return; }
  if (bMode() === "show") {
    $("#bRes").innerHTML = bRes.shows.length ? bRes.shows.map((a, i) => `<button type="button" class="showhit${a.slug === D().slug ? " on" : ""}" data-show="${i}">
      <img src="${esc(a.images?.nodes?.[0]?.link || "")}" alt="" loading="lazy">
      <span><b>${esc(aName(a))}</b><small>${esc([a.title.english && a.title.english !== a.title.romaji ? a.title.romaji : "", (a.format || "").replace("_", " "), a.year].filter(Boolean).join(" · "))}</small></span></button>`).join("")
      : '<p class="hint">Nothing found. Try the Japanese or the English title.</p>';
    return;
  }
  const have = new Set(D().songs.map(atKey));
  $("#bRes").innerHTML = bRes.themes.length ? bRes.themes.map((t, i) => atRow(t, i, have.has(t.anime.slug + "/" + t.slug)
    ? '<button type="button" disabled>Added</button>' : `<button type="button" class="primary" data-add="${i}">Add</button>`)).join("")
    : `<p class="hint">No ${bWant().length > 1 ? "songs" : bWant()[0] === "ED" ? "endings" : "openings"} found. Try the anime's Japanese name, or the artist.</p>`;
}
function atRow(t, i, action){
  const at = atFrom(t), s = { anime: aName(t.anime), at }, artist = tArtist(t);
  return `<div class="atrow">${thumb(s)}
    <div class="meta"><b>${esc(tTitle(t))}</b><small><span class="tag ${tType(t)}">${tType(t)}${esc(tNum(t))}</span>${esc(aName(t.anime))}${artist ? " · " + esc(artist) : ""}</small></div>
    <button type="button" class="atplay" data-prev="${i}" aria-label="Preview">${ICON_PLAY}</button>${action}</div>`;
}
$("#bKinds").onclick = e => { const b = e.target.closest("button[data-kind]"); if (!b || editing()) return; drafts.kind = b.dataset.kind; saveDrafts(); renderBuilder(); $("#bQ").focus(); };
$("#bName").oninput = e => { D().name = e.target.value; saveDrafts(); };
$("#bBy").oninput = e => { if (drafts.edit) { drafts.edit.by = e.target.value; saveDrafts(); } };
$("#bForm").onsubmit = async e => {
  e.preventDefault(); const q = $("#bQ").value.trim(), kind = bMode(); if (!q) return;
  $("#bRes").innerHTML = '<p class="hint">Searching…</p>';
  try {
    if (kind === "show") bRes = { kind, themes: [], shows: (await atQuery(`query($q:String!){ search(search:$q, first:10){ anime { ...A year season format } } }`, { q })).search.anime };
    else { const want = bWant(); bRes = { kind, shows: [], themes: (await freeSearch(q)).filter(t => want.includes(tType(t))) }; }
    renderBRes();
  } catch(err) { console.error(err); $("#bRes").innerHTML = '<p class="hint">Couldn\'t reach AnimeThemes. Try again in a bit.</p>'; }
};
$("#bRes").onclick = e => {
  const p = e.target.closest("[data-prev]"); if (p) return openTheater(songFromTheme(bRes.themes[p.dataset.prev]));
  const a = e.target.closest("[data-add]");
  if (a) { D().songs.push(cleanSong(songFromTheme(bRes.themes[a.dataset.add]))); saveDrafts(); renderBuilder(); return; }
  const sh = e.target.closest("[data-show]"); if (sh) loadShow(bRes.shows[sh.dataset.show]);
};
$("#bSongs").onclick = e => {
  const p = e.target.closest("[data-bprev]"); if (p) return openTheater(mkSong(D().songs[p.dataset.bprev]));
  const x = e.target.closest("[data-bdel]"); if (x) { D().songs.splice(+x.dataset.bdel, 1); saveDrafts(); renderBuilder(); }
};
$("#bSongs").onchange = e => {
  const c = e.target.closest("input[data-g]"); if (!c) return;
  D().groups[c.dataset.g].rows[c.dataset.r].on = c.checked; saveDrafts(); renderBCount();
};
const draftName = () => $("#bName").value.trim();
$("#bSuggest").onclick = async () => {
  const songs = draftSongs(), name = draftName(), kind = drafts.kind;
  if (songs.length < 2) return toast("Add at least 2 songs");
  if (!name) { $("#bName").focus(); return toast("Give it a name first"); }
  if (editing()) return saveEdit();
  if (!await needAccount("suggest a list")) return;
  if (!await submitTemplate(kind, name, songs)) return;
  drafts[kind] = emptyDraft(kind); saveDrafts(); bRes = { kind: "", themes: [], shows: [] };
  setView("lists");
};
$("#bMine").onclick = () => {
  const songs = draftSongs(); if (songs.length < 2) return toast("Add at least 2 songs");
  const l = mkList(draftName() || "My list", songs.map(s => mkSong({ ...cleanSong(s), id: uid() })));
  store.lists.unshift(l); store.cur = l.id; hist = []; commit(l.id); setView("tier");
  toast("Made it. The draft is still in “Create a list” if you want to suggest it later.");
};
$("#bClear").onclick = async () => {
  if (editing()) {
    if (!await ask("Stop editing?", `<p>Changes you haven't saved to “${esc(drafts.edit.name)}” will be lost.</p>`, "Stop editing")) return;
    return endEdit();
  }
  if (!draftSongs().length && !draftName()) return;
  if (!await ask("Clear this draft?", `<p>The name and all ${plural(draftSongs().length, "song")} will be removed.</p>`, "Clear")) return;
  drafts[drafts.kind] = emptyDraft(drafts.kind); saveDrafts(); renderBuilder();
};

// Admins: edit an official list in the builder. Its kind and number stay the same (they decide its Discord channel).
async function startEdit(t){
  if (drafts.edit && drafts.edit.id !== t.id &&
      !await ask("Switch lists?", `<p>You're still editing “${esc(drafts.edit.name)}”. Unsaved changes to it will be lost.</p>`, "Edit this one")) return;
  if (drafts.edit?.id !== t.id)
    drafts.edit = { id: t.id, kind: kindOf(t), num: t.num, name: t.name, by: t.created_by_name || "", songs: t.songs.map(cleanSong) };
  bRes = { kind: "", themes: [], shows: [] }; $("#bQ").value = "";
  saveDrafts(); setView("create");
}
function endEdit(){
  drafts.edit = null; bRes = { kind: "", themes: [], shows: [] }; saveDrafts();
  setView("lists");
}
async function saveEdit(){
  const e = drafts.edit, songs = draftSongs().map(cleanSong), name = draftName(), by = $("#bBy").value.trim();
  const old = templates.find(x => x.id === e.id);
  const added = old ? songs.filter(s => !old.songs.some(o => sameSong(o, s))).length : 0;
  const removed = old ? old.songs.filter(o => !songs.some(s => sameSong(o, s))).length : 0;
  if (!await ask(`Save “${name}”?`, `
    <p>${[added && `${plural(added, "song")} added`, removed && `${plural(removed, "song")} removed`, old && old.name !== name && `renamed from “${esc(old.name)}”`].filter(Boolean).join(", ") || "Saving your changes"}.</p>
    <p class="hint">Everyone's ranking of this list updates the next time they open the site. Tiers they already gave stay put.</p>`, "Save")) return;
  const { error } = await sb.from("templates").update({ name, songs, created_by_name: by || null }).eq("id", e.id);
  if (error) { console.error(error); return toast("Couldn't save it. Are you still logged in as an admin?"); }
  toast("Saved");
  tplKind = e.kind; endEdit(); loadTemplates();
}

// Show lists: get every opening and ending from all of a show's seasons.
const SEASON_ORDER = { WINTER: 0, SPRING: 1, SUMMER: 2, FALL: 3 };
const airOrder = (a, b) => (a.year || 9999) - (b.year || 9999) || (SEASON_ORDER[a.season] ?? 4) - (SEASON_ORDER[b.season] ?? 4) || a.slug.localeCompare(b.slug);
// "Kaguya-sama wa Kokurasetai?: ..." and "Kaguya-sama wa Kokurasetai: Ultra Romantic" share the stem "kaguyasamawakokurasetai"
const showStem = a => norm(a.title.romaji.replace(/\s*\((TV|\d{4})\)\s*$/, "").split(/\?|: /)[0]);
const TVISH = ["TV", "ONA", "TV_SHORT"];
async function loadShow(pick){
  if (!pick) return;
  $("#bSongs").innerHTML = '<p class="hint">Getting its songs…</p>';
  const SHOW = `...A year season format animethemes { ...T group { name } }`;
  let hits;
  try {
    hits = (await atQuery(`query($q:String!){ search(search:$q, first:10){ anime { ${SHOW} series { nodes { anime(first:100){ nodes { ${SHOW} } } } } } } }`,
      { q: pick.title.romaji })).search.anime;
  } catch(e) { console.error(e); renderBuilder(); return toast("Couldn't reach AnimeThemes. Try again in a moment."); }
  const me = hits.find(a => a.slug === pick.slug);
  if (!me) { renderBuilder(); return toast("Couldn't load that show's songs. Try searching its Japanese title."); }
  // the show, its series on AnimeThemes, and same-named seasons that aren't linked as a series
  const stem = showStem(me), pool = new Map([[me.slug, me]]);
  me.series?.nodes.forEach(s => s.anime.nodes.forEach(a => pool.set(a.slug, a)));
  hits.forEach(a => { if (showStem(a).startsWith(stem)) pool.set(a.slug, a); });
  const seen = new Set();
  const groups = [...pool.values()].sort(airOrder).map(a => {
    const own = norm(a.title.romaji).startsWith(stem) && TVISH.includes(a.format);
    const rows = a.animethemes.filter(t => (t.type === "OP" || t.type === "ED") && atFrom({ ...t, anime: a }))
      .sort((x, y) => x.type.localeCompare(y.type) * -1 || +tNum(x) - +tNum(y))   // OPs first, then EDs
      .map(t => {
        const key = tType(t) + norm(tTitle(t)), on = own && !t.group && !seen.has(key);
        if (on) seen.add(key);
        return { on, tag: tType(t) + tNum(t), group: t.group?.name || "", s: cleanSong(songFromTheme({ ...t, anime: a })) };
      });
    return rows.length ? { title: aName(a), sub: [(a.format || "").replace("_", " "), a.year].filter(Boolean).join(" "), rows } : null;
  }).filter(Boolean);
  if (!groups.length) { renderBuilder(); return toast("AnimeThemes has no videos for that show yet"); }
  const first = [...pool.values()].filter(a => norm(a.title.romaji).startsWith(stem) && TVISH.includes(a.format)).sort(airOrder)[0] || me;
  drafts.show = { name: aName(first), slug: pick.slug, groups }; saveDrafts();
  $("#bName").value = aName(first); renderBuilder();
}

/* ---------- my rankings (tier view) ---------- */
function renderLists(){
  const off = store.lists.filter(l => l.tpl).sort((a, b) => KORDER[kindOf(a.tpl)] - KORDER[kindOf(b.tpl)] || a.tpl.num - b.tpl.num);
  const own = store.lists.filter(l => !l.tpl);
  const opt = l => `<option value="${esc(l.id)}"${l.id === store.cur ? " selected" : ""}>${l.tpl ? esc(tplPrefix(l.tpl)) : ""}${esc(l.name)}</option>`;
  $("#listSel").innerHTML = (off.length ? `<optgroup label="Official lists">${off.map(opt).join("")}</optgroup>` : "")
    + (own.length ? `<optgroup label="Your own lists">${own.map(opt).join("")}</optgroup>` : "");
}
$("#listSel").onchange = e => { stopInline(); store.cur = e.target.value; sel = null; hist = []; saveLocal(); renderTier(); matchMissing(); };
function card(s){
  return `<div class="card${sel === s.id ? " sel" : ""}${inlineId === s.id ? " playing" : ""}" draggable="${inlineId !== s.id}" data-id="${esc(s.id)}" tabindex="0" role="button" aria-label="${esc(s.title)}, ${esc(s.anime)} ${esc(typeName(s))}">
    ${thumb(s, `<button class="pb" aria-label="Play ${esc(s.title)}">${ICON_PLAY}</button>`)}
    <div class="meta"><b>${esc(s.title)}</b><small><span class="tag ${esc(s.type)}">${esc(s.type)}${esc(s.num)}</span>${esc(s.anime)}</small></div></div>`;
}
function renderTier(){
  const l = L();
  $("#rankEmpty").hidden = !!l; $("#rankBody").hidden = !l;
  const s = l && sel && findSong(sel);
  $("#sheet").classList.toggle("on", !!s); document.body.classList.toggle("sheeton", !!s);
  if (!l) return;
  renderLists();
  $("#postBtn").hidden = !sb || !l.tpl;
  $("#board").innerHTML = l.tiers.map(t => {
    const list = l.songs.filter(s => s.tier === t.n);
    return `<div class="row" data-t="${esc(t.n)}"><button class="lab" style="background:${esc(t.c)}" data-t="${esc(t.n)}" aria-label="Move to ${esc(t.n)} tier">${esc(t.n)}</button>
      <div class="zone" data-t="${esc(t.n)}">${list.map(card).join("")}</div></div>`;
  }).join("");
  const pool = l.songs.filter(s => !isRanked(s));
  $("#pool").innerHTML = pool.length ? pool.map(card).join("") : `<div class="empty">${l.songs.length ? "Everything's ranked. Nice." : "This list has no songs."}</div>`;
  if (s) $("#selName").textContent = `${s.title} → tap a tier`;
  mountInline();
}
function move(id, tier, beforeId){
  const l = L(), i = l.songs.findIndex(s => s.id === id); if (i < 0) return;
  snap(); const [s] = l.songs.splice(i, 1); s.tier = tier;
  const j = beforeId ? l.songs.findIndex(x => x.id === beforeId) : -1;
  j < 0 ? l.songs.push(s) : l.songs.splice(j, 0, s); commit();
}
$("#undo").onclick = () => { if (!hist.length) return toast("Nothing to undo"); const prev = JSON.parse(hist.pop()); const i = store.lists.findIndex(l => l.id === prev.id); if (i < 0) return; store.lists[i] = prev; sel = null; commit(prev.id); renderTier(); };
$("#moreBtn").onclick = async () => {
  const l = L(); if (!l) return;
  const missing = l.songs.filter(x => !x.at?.v).length;
  const what = l.tpl ? "ranking" : "list";
  const pick = await menu(l.name, [
    { v: "reset", label: "Start over", sub: "Move every song back to Unranked. Undo brings them back." },
    ...(missing ? [{ v: "find", label: "Find missing videos", sub: `${plural(missing, "song")} without a video yet.` }] : []),
    { v: "delete", label: `Delete this ${what}`, sub: l.tpl ? "Your ranking goes away. The official list stays." : "The list and its rankings are gone for good.", danger: true },
  ]);
  if (pick === "reset") { snap(); l.songs.forEach(s => s.tier = ""); commit(); stopInline(); renderTier(); toast("Everything's back in Unranked"); }
  if (pick === "find") matchMissing(true);
  if (pick === "delete") {
    if (!await ask(`Delete this ${what}?`, `<p>“${esc(l.name)}” will be gone for good.</p>`, "Delete")) return;
    stopInline();
    store.lists = store.lists.filter(x => x.id !== l.id); store.cur = store.lists[0]?.id || null; hist = []; saveLocal();
    if (sb && user) await sb.from("tierlists").delete().eq("id", l.id);
    renderTier(); toast("Deleted");
  }
};

document.addEventListener("click", e => {
  const g = e.target.closest("[data-goto]"); if (g) return setView(g.dataset.goto);
  if (view !== "tier" || e.target.closest("dialog,.sheet,header,form,.thumb video,.rankhead")) return;
  if (e.target.closest(".inlx")) { stopInline(); return; }
  const pb = e.target.closest(".pb"); if (pb) { e.stopPropagation(); play(findSong(pb.closest(".card").dataset.id)); return; }
  const c = e.target.closest(".card"), zone = e.target.closest("[data-t]");
  if (c && !(sel && sel !== c.dataset.id)) { sel = sel === c.dataset.id ? null : c.dataset.id; renderTier(); return; }
  if (sel && zone) { move(sel, zone.dataset.t, c && c.dataset.id !== sel ? c.dataset.id : null); sel = null; renderTier(); }
});
document.addEventListener("dblclick", e => {
  if (view !== "tier") return;
  const th = e.target.closest(".card .thumb"); if (!th || e.target.closest("video,.inlx")) return;
  sel = null; play(findSong(th.closest(".card").dataset.id));
});
document.addEventListener("keydown", e => {
  if (e.target.closest?.("input,textarea,select,dialog,video")) return;
  if (view === "party") return partyKey(e);
  if (view !== "tier" || !L()) return;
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

/* sheet actions */
$("#sDone").onclick = () => { sel = null; renderTier(); };
$("#sUnrank").onclick = () => { move(sel, ""); sel = null; renderTier(); };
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
    const p = e.target.closest("[data-prev]"); if (p) return openTheater(songFromTheme(results[p.dataset.prev]));
    const u = e.target.closest("[data-use]"); if (u) { $("#pickVal").value = u.dataset.use; $("#dlg").close("ok"); }
  };
  go("");
  const f = await done; if (!f || f.get("pick") === "") return;
  snap(); applyTheme(s, results[+f.get("pick")]); commit(); renderTier(); toast("Video set");
};

/* ---------- party mode ---------- */
// Rank an official list together. The host's screen plays each song (share it on Discord), and every player gets a tier
// for it: the host can click it for them, or a player can join with the party code and click it on their own device.
// Parties live in Supabase (tables parties + party_players) and stay in sync live.
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
let party = null;   // { row, players, names: user id -> username, chan, isHost, me: my player key, tab, localPlay, pending }
const pState = () => party.row.state;
const pSong = () => pState().songs[pState().cur] || null;
const pName = p => (p.user_id && party.names.get(p.user_id)) || p.name;
const pPlayers = () => [...party.players].sort((a, b) => a.pos - b.pos || String(a.joined_at).localeCompare(String(b.joined_at)));
const pickOf = (p, s) => p.picks?.[s.id] || "";
const partyErr = e => /PGRST205|42P01/.test(e?.code || "") ? "Party mode needs the database update: run supabase.sql again in the SQL Editor." : "Something went wrong with the party. Try again.";
// Each player's order of songs within their tiers is kept next to their picks, as "id,id,id" under this key.
// Songs not in it (picked since the last reorder) go after the ordered ones, so a new pick lands at the end of its tier.
const ORD = "~order";
const pOrder = p => String(p.picks?.[ORD] || "").split(",").filter(Boolean);
const playerSongs = p => {
  const at = new Map(pOrder(p).map((id, i) => [id, i])), n = at.size;
  return pState().songs.map((s, i) => [at.has(s.id) ? at.get(s.id) : n + i, { ...s, tier: pickOf(p, s) }])
    .sort((a, b) => a[0] - b[0]).map(x => x[1]);
};
function groupSongs(){
  const st = pState(), idx = Object.fromEntries(st.tiers.map((t, i) => [t.n, i]));
  return st.songs.map(s => {
    const v = party.players.map(p => idx[pickOf(p, s)]).filter(x => x !== undefined);
    return { ...s, tier: v.length ? st.tiers[Math.round(v.reduce((a, b) => a + b, 0) / v.length)].n : "" };
  });
}
async function loadNames(){
  const ids = [...new Set(party.players.map(p => p.user_id).filter(id => id && !party.names.has(id)))];
  if (!ids.length) return;
  const { data } = await sb.from("profiles").select("id,username").in("id", ids);
  data?.forEach(r => party.names.set(r.id, r.username));
}
// Called when the Party tab opens: reopen the party this browser was in, or show the lobby.
let opening = null;
function enterParty(){
  if (party || !store.party || !user) return renderParty();
  if (!opening) opening = openParty(store.party).then(ok => { opening = null; if (!ok) renderParty(); });
}
async function hostParty(t){
  if (!await needAccount("host a party")) return;
  if (party?.isHost && !await ask("Start a new party?", `<p>You're hosting “${esc(pState().name)}”. It keeps going (you can go back to it from the Party tab), but this browser switches to the new one.</p>`, "Start it")) return;
  const state = { name: t.name, kind: kindOf(t), num: t.num, tiers: newTiers(), songs: t.songs.map(s => ({ ...cleanSong(s), id: uid() })), cur: 0 };
  sb.from("parties").delete().eq("host_id", user.id).lt("created_at", new Date(Date.now() - 3 * 864e5).toISOString()).then(() => {});   // tidy up old ones
  let row = null;
  for (let i = 0; i < 5 && !row; i++) {
    const code = Array.from(crypto.getRandomValues(new Uint8Array(5)), b => CODE_CHARS[b % CODE_CHARS.length]).join("");
    const { data, error } = await sb.from("parties").insert({ code, template_id: t.id, state }).select().single();
    if (!error) row = data;
    else if (error.code !== "23505") { console.error(error); return toast(partyErr(error)); }
  }
  if (!row) return toast("Couldn't start the party. Try again.");
  const { error } = await sb.from("party_players").insert({ party_id: row.id, key: user.id, name: profile.username, user_id: user.id, pos: 0 });
  if (error) console.error(error);
  store.party = row.id; saveLocal();
  await openParty(row.id);
  setView("party");
  toast(`Party started. The code is ${row.code}`);
}
async function joinParty(code){
  if (!await needAccount("join a party")) return;
  code = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 5) return toast("Party codes are 5 letters and numbers");
  const { data: row, error } = await sb.from("parties").select("id").eq("code", code).maybeSingle();
  if (error) { console.error(error); return toast(partyErr(error)); }
  if (!row) return toast("No party with that code. Check it with the host.");
  const { data: mine } = await sb.from("party_players").select("key").eq("party_id", row.id).eq("user_id", user.id).limit(1);
  if (!mine?.length) {
    const { error: e2 } = await sb.from("party_players").insert({ party_id: row.id, key: user.id, name: profile.username, user_id: user.id, pos: 50 });
    if (e2 && e2.code !== "23505") { console.error(e2); return toast("Couldn't join the party"); }
  }
  store.party = row.id; saveLocal();
  await openParty(row.id);
}
async function openParty(id){
  closeParty(false);
  const [{ data: row, error }, { data: players }] = await Promise.all([
    sb.from("parties").select("*").eq("id", id).maybeSingle(),
    sb.from("party_players").select("*").eq("party_id", id)]);
  if (error) { console.error(error); toast(partyErr(error)); return false; }
  if (!row) { if (store.party === id) { store.party = null; saveLocal(); } toast("That party has ended"); return false; }
  party = { row, players: players || [], names: new Map(), isHost: row.host_id === user.id, me: null, tab: null, localPlay: false, pending: new Map(), subscribed: false };
  await loadNames();
  const live = party;
  party.chan = sb.channel("party-" + id)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "parties", filter: `id=eq.${id}` }, e => { if (party === live) onPartyRow(e.new); })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "parties" }, e => { if (party === live && e.old?.id === id) partyEnded(); })
    .on("postgres_changes", { event: "*", schema: "public", table: "party_players", filter: `party_id=eq.${id}` }, e => { if (party === live) onPlayerRow(e); })
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "party_players" }, e => { if (party === live) onPlayerRow(e); })
    .subscribe(status => {
      if (party !== live) return;
      if (status === "SUBSCRIBED") { if (live.subscribed) refetchParty(); live.subscribed = true; }   // reconnected: catch up on what was missed
    });
  renderParty();
  return true;
}
async function refetchParty(){
  if (!party) return;
  const live = party;
  const [{ data: row }, { data: players }] = await Promise.all([
    sb.from("parties").select("*").eq("id", live.row.id).maybeSingle(),
    sb.from("party_players").select("*").eq("party_id", live.row.id)]);
  if (party !== live) return;
  if (!row) return partyEnded();
  if (!live.isHost) live.row = row;
  live.players = (players || []).map(p => live.pending.get(p.key) ? live.players.find(x => x.key === p.key) || p : p);
  await loadNames(); renderParty();
}
function onPartyRow(row){
  if (party.isHost) return;   // the host is the only one who changes it, and already has the newest copy
  party.row = row; renderParty();
}
async function onPlayerRow(e){
  const r = e.eventType === "DELETE" ? e.old : e.new;
  if (!r || r.party_id !== party.row.id) return;
  if (e.eventType === "DELETE") party.players = party.players.filter(p => p.key !== r.key);
  else {
    if (party.pending.get(r.key)) return;   // our own click is still on its way; its result arrives after
    const i = party.players.findIndex(p => p.key === r.key);
    i < 0 ? party.players.push(r) : (party.players[i] = r);
    await loadNames();
  }
  renderParty();
}
function closeParty(forget = true){
  if (party?.chan) sb.removeChannel(party.chan);
  if (party) partyP.stop();
  party = null;
  if (forget && store.party) { store.party = null; saveLocal(); }
}
function partyEnded(){ toast("The party has ended"); closeParty(); renderParty(); }

// Give a player a tier for a song. Clicking the tier they already have takes it away.
function setPick(key, songId, tier){
  const p = party.players.find(x => x.key === key); if (!p) return;
  const t = (p.picks || {})[songId] === tier ? "" : tier, changes = { [songId]: t }, ord = pOrder(p);
  // once the board has been rearranged, each new pick goes on the end of the order, so it lands at the end of its tier
  if (ord.length) changes[ORD] = [...ord.filter(id => id !== songId), ...(t ? [songId] : [])].join(",");
  return writePicks(key, changes);
}
// Move a song on a player's board: into a tier ("" = unranked), before another song or else to the end of that tier.
function moveInParty(key, songId, tier, beforeId){
  const p = party.players.find(x => x.key === key); if (!p) return;
  const songs = playerSongs(p), moving = songs.find(s => s.id === songId); if (!moving) return;
  const rest = songs.filter(s => s.id !== songId);
  let i = beforeId ? rest.findIndex(s => s.id === beforeId) : -1;
  if (i < 0) { const last = rest.map(s => s.tier).lastIndexOf(tier); i = last < 0 ? rest.length : last + 1; }
  rest.splice(i, 0, moving);
  // only ranked songs get a place in the order, so a song picked later still lands at the end of its tier
  const changes = { [ORD]: rest.filter(s => s.id === songId ? tier : s.tier).map(s => s.id).join(",") };
  if (pickOf(p, moving) !== tier) changes[songId] = tier;
  return writePicks(key, changes);
}
// Save some of a player's picks (song id -> tier, "" removes it). Shows the change straight away,
// then saves each one without overwriting picks someone else makes at the same moment.
async function writePicks(key, changes){
  const p = party.players.find(x => x.key === key); if (!p) return;
  p.picks = { ...(p.picks || {}) };
  Object.entries(changes).forEach(([s, t]) => { if (t) p.picks[s] = t; else delete p.picks[s]; });
  renderParty();
  const live = party;
  live.pending.set(key, (live.pending.get(key) || 0) + 1);
  let error = null;
  for (const [s, t] of Object.entries(changes)) error = (await sb.rpc("party_pick", { p: live.row.id, k: key, s, t })).error || error;
  const left = live.pending.get(key) - 1; left ? live.pending.set(key, left) : live.pending.delete(key);
  if (error) { console.error(error); toast("Couldn't save that pick"); }
  if (!left && party === live) {   // catch up on anything that changed while we were saving
    const { data } = await sb.from("party_players").select("*").eq("party_id", live.row.id).eq("key", key).maybeSingle();
    if (data && party === live && !live.pending.get(key)) { const i = live.players.findIndex(x => x.key === key); if (i >= 0) live.players[i] = data; renderParty(); }
  }
}
async function setCur(i){
  const st = pState(); if (!party.isHost || i < 0 || i >= st.songs.length || i === st.cur) return;
  party.row.state = { ...st, cur: i }; renderParty();
  const { error } = await sb.from("parties").update({ state: party.row.state, updated_at: new Date().toISOString() }).eq("id", party.row.id);
  if (error) { console.error(error); toast("Couldn't move to that song"); }
}
function partyKey(e){
  if (!party?.isHost) return;
  if (e.key === "ArrowRight") { e.preventDefault(); setCur(pState().cur + 1); }
  if (e.key === "ArrowLeft") { e.preventDefault(); setCur(pState().cur - 1); }
}
async function editPlayer(p, msg = ""){
  const linked = p?.user_id ? party.names.get(p.user_id) || "" : "";
  const f = await ask(p ? `Edit ${pName(p)}` : "Add a player", `
    ${msg ? `<p class="err">${esc(msg)}</p>` : ""}
    <label>Name<input name="name" maxlength="40" value="${esc(p?.name || "")}" placeholder="Alice"></label>
    <label>Their account <small class="hint">(optional)</small><input name="acct" maxlength="24" value="${esc(linked)}" placeholder="Username on this site"></label>
    <p class="hint">With an account linked, their Discord post uses their username, and they can also click their own tiers by joining with the party code.${p ? "" : " Players who join with the code show up on their own."}</p>
    ${p && p.user_id !== party.row.host_id ? '<label class="check"><input type="checkbox" name="remove"> Remove them from the party</label>' : ""}`, p ? "Save" : "Add");
  if (!f) return;
  if (f.get("remove")) {
    if (!await ask(`Remove ${pName(p)}?`, "<p>Their picks for this party are deleted too.</p>", "Remove")) return;
    const { error } = await sb.from("party_players").delete().eq("party_id", party.row.id).eq("key", p.key);
    if (error) return toast("Couldn't remove them");
    party.players = party.players.filter(x => x.key !== p.key); return renderParty();
  }
  const acct = f.get("acct").trim();
  let name = f.get("name").trim(), uidLinked = null;
  if (acct) {
    const { data } = await sb.from("profiles").select("id,username").eq("username_lower", acct.toLowerCase()).maybeSingle();
    if (!data) return editPlayer(p, `There's no account called “${acct}”.`);
    if (party.players.some(x => x.user_id === data.id && x.key !== p?.key)) return editPlayer(p, `${data.username} is already in the party.`);
    uidLinked = data.id; party.names.set(data.id, data.username); name ||= data.username;
  }
  if (!name) return editPlayer(p, "Give them a name or link their account.");
  if (p) {
    const { error } = await sb.from("party_players").update({ name, user_id: uidLinked }).eq("party_id", party.row.id).eq("key", p.key);
    if (error) { console.error(error); return toast("Couldn't save that"); }
    Object.assign(p, { name, user_id: uidLinked });
  } else {
    const row = { party_id: party.row.id, key: uid(), name, user_id: uidLinked, pos: Math.max(0, ...party.players.map(x => x.pos)) + 1, picks: {} };
    const { data, error } = await sb.from("party_players").insert(row).select().single();
    if (error) { console.error(error); return toast("Couldn't add them"); }
    if (!party.players.some(x => x.key === data.key)) party.players.push(data);
    party.tab = data.key;
  }
  renderParty();
}
async function postParty(){
  if (!await needAccount("post to Discord")) return;
  const st = pState(), n = st.songs.length;
  if (st.num == null) return toast("Only official lists post to Discord");
  const channel = KINDS[st.kind]?.channel(st.num) || `tierlist-${st.num}`;
  const can = pPlayers().filter(p => party.isHost || p.user_id === user.id);
  const count = p => st.songs.filter(s => pickOf(p, s)).length;
  const f = await ask("Post to Discord", `
    <p>Each list posts in <b>#${esc(channel)}</b> as its own message, with its picture.</p>
    <div class="checks">${can.map(p => `<label class="check"><input type="checkbox" name="k" value="${esc(p.key)}"${count(p) ? " checked" : ""}>
      <span><b>${esc(pName(p))}'s ${esc(tplName(st))}</b><small>${count(p)}/${n} ranked · ${p.user_id ? "account " + esc(party.names.get(p.user_id) || "") : "no account linked, posts under this name"}</small></span></label>`).join("")}</div>
    ${party.isHost ? '<p class="hint">To post under someone\'s username, click ✎ next to their name and link their account first.</p>' : ""}`, "Post");
  if (!f) return;
  const keys = f.getAll("k"); if (!keys.length) return;
  let posted = 0;
  for (const k of keys) {
    const p = party.players.find(x => x.key === k); if (!p) continue;
    if (!count(p)) { toast(`${pName(p)} hasn't ranked anything, skipping`); await sleep(1200); continue; }
    toast(`Posting ${pName(p)}'s list… (${posted + 1} of ${keys.length})`);
    const blob = await renderImage({ tiers: st.tiers, songs: playerSongs(p) }, `${pName(p)}'s ${tplName(st)}`);
    const r = blob ? await sendPost({ party_id: party.row.id, player: k }, blob) : { ok: false, error: "Couldn't make the picture" };
    if (!r.ok) return toast(`${pName(p)}: ${r.error}`);
    posted++; await sleep(1200);
  }
  if (posted) toast(`Posted ${plural(posted, "list")} in #${channel}!`);
}
async function savePartyToMine(){
  const p = party.players.find(x => x.user_id === user?.id); if (!p) return;
  const st = pState(), tid = party.row.template_id;
  const songs = playerSongs(p).map(s => mkSong({ ...cleanSong(s), tier: s.tier }));
  let l = tid && store.lists.find(x => x.tpl?.id === tid);
  if (l) {
    if (!await ask("Replace your ranking?", `<p>You already have a ranking of “${esc(l.name)}”. Your party picks replace it.</p>`, "Replace")) return;
    l.songs = songs; l.tiers = st.tiers.map(t => ({ ...t }));
  } else {
    l = mkList(st.name, songs);
    if (tid) l.tpl = { id: tid, num: st.num, kind: st.kind };
    store.lists.unshift(l);
  }
  commit(l.id); toast("Saved to My rankings");
}

function renderParty(){
  $("#pLobby").hidden = !!party; $("#pRoom").hidden = !party;
  if (!party) { partyP.stop(); return renderLobby(); }
  const st = pState(), s = pSong(), n = st.songs.length, players = pPlayers(), host = party.isHost;
  const kindTag = st.kind && st.kind !== "op" ? KINDS[st.kind].tag + " " : "";
  const hostP = party.players.find(p => p.user_id === party.row.host_id);
  $("#pHead").innerHTML = `
    <div class="pcode"><small>Party code</small><b>${esc(party.row.code)}</b></div>
    <div class="ptitle"><b>${st.num != null ? `${esc(kindTag)}#${esc(st.num)} · ` : ""}${esc(st.name)}</b>
      <small>${host ? "You're hosting. Friends join from the Party tab with the code, or you click tiers for them. ← → keys change the song."
        : `Hosted by ${esc(hostP ? pName(hostP) : "someone")}. The host picks the song; click your tier for each one.`}</small></div>
    <div class="pbtns">${host ? '<button data-pact="add">Add player</button><button data-pact="end">End party</button>' : ""}<button data-pact="leave">Leave</button></div>`;

  // the song: the host's screen plays it; players see its cover unless they turn on "Play here too"
  const showVideo = host || party.localPlay;
  $("#pCover").hidden = showVideo;
  if (s && showVideo) { if (partyP.song?.id !== s.id) partyP.play(s); }
  else { partyP.stop(); $("#pVideo").hidden = true; $("#pYT").hidden = true; }
  if (!showVideo && s) $("#pCover").innerHTML = `<div class="pcoverart" style="${s.at?.cover ? `background-image:url('${esc(s.at.cover)}')` : `background:hsl(${hue(s.anime)} 55% 38%)`}"></div>
    <button data-pact="playhere" class="primary">Play here too</button>`;
  const done = x => players.length && players.every(p => pickOf(p, x));
  const group = s && done(s) ? groupSongs()[st.cur].tier : "";
  $("#pNow").innerHTML = s ? `
    <div class="pnowt"><small>Song ${st.cur + 1} of ${n} · ${esc(typeName(s))}</small><b>${esc(s.title)}</b><span>${esc(s.anime)}${s.artist ? " · " + esc(s.artist) : ""}</span></div>
    ${host ? `<div class="pnav"><button data-pact="prev"${st.cur ? "" : " disabled"}>← Previous</button>${group ? `<span class="pgroup">Group: <b style="background:${esc(st.tiers.find(t => t.n === group)?.c)}">${esc(group)}</b></span>` : ""}<button data-pact="next" class="primary"${st.cur < n - 1 ? "" : " disabled"}>Next →</button></div>`
      : group ? `<div class="pnav"><span class="pgroup">Group: <b style="background:${esc(st.tiers.find(t => t.n === group)?.c)}">${esc(group)}</b></span></div>` : ""}
    <div class="pstrip">${st.songs.map((x, i) => `<button data-go="${i}" class="${i === st.cur ? "on" : ""}${done(x) ? " done" : ""}"${host ? "" : " disabled"} title="${esc(x.title)} (${esc(x.anime)})">${i + 1}</button>`).join("")}</div>` : "";

  // a row per player with their tier for this song
  $("#pPlayers").innerHTML = `<h3>Players</h3>` + players.map(p => {
    const mine = p.user_id && p.user_id === user?.id, can = host || mine, cur = s ? pickOf(p, s) : "";
    const ranked = st.songs.filter(x => pickOf(p, x)).length;
    return `<div class="prow${mine ? " me" : ""}">
      <div class="pname"><b>${esc(pName(p))}${mine ? " <small>(you)</small>" : ""}</b><small>${ranked}/${n} ranked${p.user_id && !mine ? " · account linked" : ""}</small>
        ${host ? `<button class="pedit" data-pedit="${esc(p.key)}" aria-label="Edit ${esc(pName(p))}">✎</button>` : ""}</div>
      <div class="ptiers${cur ? " has" : ""}">${st.tiers.map(t => `<button style="--c:${esc(t.c)}" class="${cur === t.n ? "on" : ""}"${can ? ` data-pick="${esc(p.key)}" data-t="${esc(t.n)}"` : " disabled"} aria-label="${esc(pName(p))}: ${esc(t.n)}">${esc(t.n)}</button>`).join("")}</div>
    </div>`;
  }).join("") + (host ? '<button class="padd" data-pact="add">+ Add player</button>' : "");

  renderBoards();
}
// Everyone's boards so far, plus the group average. Your own board (or anyone's, for the host) can be rearranged:
// drag a song, or tap it and then tap where it goes.
function renderBoards(){
  if (pDrag) { pDrag.later = true; return; }   // don't redraw under a song being dragged
  const st = pState(), s = pSong(), players = pPlayers(), host = party.isHost;
  const tabs = [...players.map(p => [p.key, pName(p)]), ["group", "Group average"]];
  if (!tabs.some(t => t[0] === party.tab)) party.tab = (players.find(p => p.user_id === user?.id) || players[0])?.key || "group";
  const tp = party.players.find(p => p.key === party.tab);
  const me = party.players.find(p => p.user_id === user?.id);
  const canPost = host || !!me, canEdit = !!tp && (host || tp.user_id === user?.id);
  if (party.pick && (!canEdit || party.pick.key !== tp.key)) party.pick = null;
  $("#pBoards").innerHTML = `
    <div class="pbhead"><h2>Boards</h2><div class="pbbtns">
      ${me ? '<button data-pact="save">Save mine to My rankings</button>' : ""}
      ${canPost && st.num != null ? `<button class="discord" data-pact="post">${host ? "Post to Discord" : "Post mine to Discord"}</button>` : ""}</div></div>
    <div class="seg ptabs">${tabs.map(([k, label]) => `<button data-ptab="${esc(k)}" aria-pressed="${k === party.tab}">${esc(label)}</button>`).join("")}</div>
    ${canEdit ? `<p class="hint mhint">${party.pick ? "Now tap the song it goes before, or a tier's letter to put it at the end of that tier." : "Drag songs to reorder them, or tap a song and then tap where it goes."}</p>` : ""}
    ${miniBoard(st.tiers, tp ? playerSongs(tp) : groupSongs(), s?.id, canEdit ? tp.key : null)}`;
}
const mcard = (s, cur, edit) => `<div class="mcard${s.id === cur ? " cur" : ""}${party?.pick?.id === s.id ? " sel" : ""}"${edit ? ` draggable="true" data-mid="${esc(s.id)}" role="button" tabindex="0"` : ""} title="${esc(s.title)} (${esc(s.anime)} ${esc(s.type)}${esc(s.num)})">${thumb(s)}<b>${esc(s.title)}</b></div>`;
// editKey: the player whose board this is, when you may rearrange it
function miniBoard(tiers, songs, cur, editKey){
  const unranked = songs.filter(s => !s.tier || !tiers.some(t => t.n === s.tier));
  // songs already played but not ranked can be dragged in from below (later ones stay hidden, no spoilers)
  const played = editKey ? unranked.filter(s => pState().songs.findIndex(x => x.id === s.id) <= pState().cur) : [];
  const later = unranked.length - played.length;
  const e = !!editKey, mt = t => e ? ` data-mt="${esc(t)}"` : "";
  return `<div class="mboard"${e ? ` data-mkey="${esc(editKey)}"` : ""}>${tiers.map(t => `<div class="mrow"${mt(t.n)}><div class="mlab" style="background:${esc(t.c)}">${esc(t.n)}</div>
    <div class="mzone">${songs.filter(s => s.tier === t.n).map(s => mcard(s, cur, e)).join("")}</div></div>`).join("")}
    ${played.length ? `<div class="mrow mpool"${mt("")}><div class="mlab">?</div><div class="mzone">${played.map(s => mcard(s, cur, e)).join("")}</div></div>` : ""}</div>
    ${(e ? later : unranked.length) ? `<p class="hint">${plural(e ? later : unranked.length, "song")} not ranked yet.</p>` : ""}`;
}
let pDrag = null;   // { key, id, later } while a song on a party board is being dragged
const mTargets = () => document.querySelectorAll("#pBoards .target").forEach(x => x.classList.remove("target"));
$("#pBoards").addEventListener("dragstart", e => {
  const c = e.target.closest(".mcard[data-mid]"), b = c?.closest("[data-mkey]"); if (!b) return;
  pDrag = { key: b.dataset.mkey, id: c.dataset.mid, later: false }; party.pick = null;
  e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.dataset.mid);
});
$("#pBoards").addEventListener("dragover", e => {
  const r = e.target.closest("[data-mt]"); if (!pDrag || !r) return;
  e.preventDefault(); mTargets(); r.classList.add("target");
});
$("#pBoards").addEventListener("drop", e => {
  const r = e.target.closest("[data-mt]"); if (!pDrag || !r) return;
  e.preventDefault();
  const c = e.target.closest(".mcard[data-mid]"), d = pDrag; pDrag = null; mTargets();
  if (party) moveInParty(d.key, d.id, r.dataset.mt, c && c.dataset.mid !== d.id ? c.dataset.mid : null);
});
$("#pBoards").addEventListener("dragend", () => {
  const d = pDrag; pDrag = null; mTargets();
  if (d?.later && party) renderBoards();
});
// tap a song, then tap the song it goes before or a tier's letter
$("#pBoards").addEventListener("click", e => {
  const b = e.target.closest("[data-mkey]"); if (!b || !party) return;
  const c = e.target.closest(".mcard[data-mid]"), lab = e.target.closest(".mlab"), row = e.target.closest("[data-mt]");
  const pick = party.pick;
  if (c && (!pick || pick.id === c.dataset.mid)) { party.pick = pick ? null : { key: b.dataset.mkey, id: c.dataset.mid }; return renderBoards(); }
  if (!pick) return;
  party.pick = null;
  if (c) return moveInParty(pick.key, pick.id, row.dataset.mt, c.dataset.mid);
  if (lab || row) return moveInParty(pick.key, pick.id, row.dataset.mt, null);
  renderBoards();
});
$("#pBoards").addEventListener("keydown", e => {   // keyboard: Enter or Space acts like a tap
  if ((e.key === "Enter" || e.key === " ") && e.target.matches(".mcard[data-mid]")) { e.preventDefault(); e.target.click(); }
});
async function renderLobby(){
  const box = $("#pLobby");
  const intro = `<h2>Party mode</h2><p class="hint lobbyintro">Rank an official list together. The host's screen plays each song (share it on Discord), and everyone gets a tier for it. The host can click tiers for everyone, or friends can join with the party code and click their own. At the end, everyone's list posts to Discord under their name.</p>`;
  if (!sb) { box.innerHTML = intro + '<p class="hint">Party mode needs accounts to be set up (see the README).</p>'; return; }
  if (!user) { box.innerHTML = intro + '<button class="primary" id="pLogin">Log in to host or join</button>'; $("#pLogin").onclick = () => authDialog("login"); return; }
  if (!tplLoaded) { box.innerHTML = intro + '<p class="hint">Loading…</p>'; return loadTemplates(); }
  const off = officialTpls();
  box.innerHTML = intro + `<div class="lobby">
    <div class="lcard"><h3>Host a party</h3><p class="hint">Pick the list to rank.</p>
      <select id="pTpl">${Object.entries(KINDS).map(([k, K]) => { const ts = off.filter(t => kindOf(t) === k);
        return ts.length ? `<optgroup label="${esc(K.label)}">${ts.map(t => `<option value="${esc(t.id)}">${esc(tplPrefix(t))}${esc(t.name)}</option>`).join("")}</optgroup>` : ""; }).join("")}</select>
      <button class="primary" data-pact="host"${off.length ? "" : " disabled"}>Start the party</button></div>
    <div class="lcard"><h3>Join a party</h3><p class="hint">Got a code from the host? Rank on your own device.</p>
      <form id="pJoin" class="atsearch"><input id="pCode" maxlength="5" placeholder="ABCDE" autocomplete="off" autocapitalize="characters" aria-label="Party code"><button class="primary">Join</button></form></div>
  </div><div id="pMine"></div>`;
  $("#pJoin").onsubmit = e => { e.preventDefault(); joinParty($("#pCode").value); };
  const { data, error } = await sb.from("party_players").select("party_id, parties(id, code, host_id, state, created_at)").eq("user_id", user.id);
  if (error) { if (/PGRST20|42P01/.test(error.code || "")) $("#pMine").innerHTML = `<p class="err">${esc(partyErr({ code: "PGRST205" }))}</p>`; return; }
  const mine = (data || []).map(r => r.parties).filter(Boolean).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6);
  if (!$("#pMine") || party) return;
  $("#pMine").innerHTML = mine.length ? `<h2>Your parties</h2><div class="tpllist">${mine.map(p => `<div class="prej">
    <b>${esc(p.state?.name || "Party")}</b><small>Code ${esc(p.code)} · ${p.host_id === user.id ? "you host" : "joined"} · ${new Date(p.created_at).toLocaleDateString()}</small>
    <div class="tplbtns"><button class="primary" data-resume="${esc(p.id)}">Open</button>${p.host_id === user.id ? `<button data-endp="${esc(p.id)}">End</button>` : ""}</div></div>`).join("")}</div>` : "";
}
$("#v-party").addEventListener("click", async e => {
  const b = e.target.closest("[data-pact],[data-pick],[data-go],[data-ptab],[data-pedit],[data-resume],[data-endp]"); if (!b) return;
  if (b.dataset.resume) { store.party = b.dataset.resume; saveLocal(); return openParty(b.dataset.resume); }
  if (b.dataset.endp) {
    if (!await ask("End this party?", "<p>Everyone's picks in it are deleted. Post or save the lists first if you want to keep them.</p>", "End it")) return;
    await sb.from("parties").delete().eq("id", b.dataset.endp); return renderLobby();
  }
  if (!party && b.dataset.pact !== "host") return;
  if (b.dataset.pick) return pSong() && setPick(b.dataset.pick, pSong().id, b.dataset.t);
  if (b.dataset.go) return setCur(+b.dataset.go);
  if (b.dataset.ptab) { party.tab = b.dataset.ptab; return renderParty(); }
  if (b.dataset.pedit) return editPlayer(party.players.find(p => p.key === b.dataset.pedit));
  switch (b.dataset.pact) {
    case "host": { const t = templates.find(x => x.id === $("#pTpl").value); if (t) hostParty(t); break; }
    case "prev": setCur(pState().cur - 1); break;
    case "next": setCur(pState().cur + 1); break;
    case "add": editPlayer(null); break;
    case "playhere": party.localPlay = true; renderParty(); break;
    case "post": postParty(); break;
    case "save": savePartyToMine(); break;
    case "leave": closeParty(); renderParty(); toast("Left. Open it again from “Your parties”."); break;
    case "end":
      if (!await ask("End the party?", "<p>Everyone's picks are deleted. Post to Discord or save the lists first if you want to keep them.</p>", "End it")) return;
      { const id = party.row.id; closeParty(); await sb.from("parties").delete().eq("id", id); renderParty(); toast("Party ended"); }
      break;
  }
});

/* ---------- views ---------- */
function setView(v){
  if (!VIEWS.includes(v)) v = "lists";
  view = v; sel = null; store.view = v; saveLocal();
  document.querySelectorAll("#tabs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.v === v));
  VIEWS.forEach(x => $("#v-" + x).hidden = x !== v);
  if (v !== "tier") { stopInline(); $("#sheet").classList.remove("on"); document.body.classList.remove("sheeton"); }
  if (v !== "party") partyP.pause();
  renderAll();
  if (v === "lists") loadTemplates();
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) setView(b.dataset.v); };
function renderAll(){
  renderAcct();
  if (view === "tier") { renderTier(); matchMissing(); }
  if (view === "lists") renderTemplates();
  if (view === "create") renderBuilder();
  if (view === "party") enterParty();
}
window.addEventListener("beforeunload", () => { if (dirty.size) flush(); });
setView(view);
})();
