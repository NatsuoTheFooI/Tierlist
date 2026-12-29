// Supabase Edge Function: post-tierlist
//
// POST (multipart form: list_id, image)  -> the bot posts "(Username)'s (List name) Tierlist" with the picture
//                                           in the channel for that list's category and number:
//                                           opening list 1 -> #tierlist-1, ending list 1 -> #ending-tierlist-1,
//                                           show list 1 -> #show-tierlist-1. If the channel is missing, the bot makes it.
// POST (party_id, player, image)         -> the same for one player's list from party mode. The host can post
//                                           anyone's (it notes "Ranked in (host)'s party"); a player can post their own.
// POST (action=sync)                     -> admins only. The bot makes the categories "Opening Tierlists",
//                                           "Ending Tierlists" and "Show Tierlists", makes a channel for every
//                                           official list that has none, and moves each list's channel into its
//                                           category in number order. The site calls this after approving a list.
// GET  ?cover=<AnimeThemes cover image URL> -> returns that image with CORS headers, so the site can draw it into the picture
//
// Needs two secrets (Edge Functions -> Secrets):
//   DISCORD_BOT_TOKEN  the bot's token (Discord Developer Portal -> your app -> Bot -> Reset Token)
//   DISCORD_GUILD_ID   your server's ID (right-click the server icon -> Copy Server ID, with Developer Mode on)
// The bot needs these permissions in the server: View Channels, Manage Channels, Send Messages, Embed Links, Attach Files.
// Only logged-in users can call it (Supabase checks the login token before this code runs).
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const COOLDOWN_MS = 60_000;          // one post per list per minute, so a double-click can't post twice
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const DISCORD = "https://discord.com/api/v10";

// Escape Discord markdown so song names like "*~Angel~*" show as typed.
const md = (s: unknown) => String(s ?? "").replace(/([\\*_~`|>#\[\]])/g, "\\$1");
// "Tierlist 1", "tier-list-1" and "tierlist1" all become "tierlist1".
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
// Channel name for each list category (the site's KINDS in app.js uses the same names).
const CHANNEL: Record<string, string> = { op: "tierlist", ed: "ending-tierlist", show: "show-tierlist" };
// The category each kind's channels live in. Discord allows 50 channels per category,
// so lists 51-100 go in "Opening Tierlists 2", and so on.
const CATEGORY: Record<string, string> = { op: "Opening Tierlists", ed: "Ending Tierlists", show: "Show Tierlists" };
const ONE: Record<string, string> = { op: "Opening list", ed: "Ending list", show: "Show list" };
const PER_CATEGORY = 50;

type Song = { title: string; anime: string; type: string; num: string; tier: string };
type List = { name: string; tiers: { n: string }[]; songs: Song[] };
type Tpl = { kind: string; num: number; name: string };
type Chan = { id: string; name: string; type: number; parent_id?: string | null; position: number };

const kindOf = (k: string) => CHANNEL[k] ? k : "op";
const chanName = (t: Tpl) => `${CHANNEL[kindOf(t.kind)]}-${t.num}`;
const catName = (t: Tpl) => { const i = Math.floor((t.num - 1) / PER_CATEGORY); return CATEGORY[kindOf(t.kind)] + (i > 0 ? ` ${i + 1}` : ""); };
// "Opening list #12", or "Show list #1: Frieren" when the name says more than the number
const topicFor = (t: Tpl) => `${ONE[kindOf(t.kind)]} #${t.num}` + (squash(t.name) === `tierlist${t.num}` ? "" : `: ${t.name}`);

function tierText(list: List): string {
  const lines = list.tiers.map(t => {
    const songs = list.songs.filter(s => s.tier === t.n);
    if (!songs.length) return "";
    return `**${md(t.n)}** — ` + songs.map(s => `${md(s.title)} (${md(s.anime)} ${md(s.type)}${md(s.num)})`).join(", ");
  }).filter(Boolean);
  const text = lines.join("\n") || "*No songs ranked yet.*";
  return text.length > 4000 ? text.slice(0, 3990) + "\n…" : text;
}

// A Discord request that failed, turned into a message for the site.
class DiscordError extends Error {
  constructor(public status: number, what: string, message?: string) {
    super(message ?? (status === 403
      ? `The bot isn't allowed to ${what}. Give its role Manage Channels, View Channels, Send Messages, Embed Links and Attach Files.`
      : status === 401 ? "Discord rejected the bot token. Reset it and update the DISCORD_BOT_TOKEN secret."
      : `Discord said no when the bot tried to ${what} (${status}).`));
  }
}

// Talks to one Discord server as the bot. Keeps the channel list so it only has to fetch it once.
function guild(botToken: string, guildId: string) {
  let channels: Chan[] = [];
  async function call(path: string, init: { method?: string; body?: unknown } = {}, what = "do that"): Promise<any> {
    const isForm = init.body instanceof FormData;
    for (let tries = 0; ; tries++) {
      const r = await fetch(DISCORD + path, {
        method: init.method ?? "GET",
        headers: { Authorization: `Bot ${botToken}`, ...(init.body && !isForm ? { "Content-Type": "application/json" } : {}) },
        body: init.body == null ? undefined : isForm ? init.body as FormData : JSON.stringify(init.body),
      });
      if (r.status === 429 && tries < 3) {   // rate limited: wait as long as Discord asks (up to 10s) and try again
        const j = await r.json().catch(() => ({}));
        await new Promise(res => setTimeout(res, Math.min(10, Number(j.retry_after) || 1) * 1000 + 100));
        continue;
      }
      if (!r.ok) { console.error("Discord", path, r.status, await r.text()); throw new DiscordError(r.status, what); }
      return r.status === 204 ? null : r.json();
    }
  }
  const findText = (name: string) => channels.find(c => (c.type === 0 || c.type === 5) && squash(c.name) === squash(name));
  async function category(name: string): Promise<Chan> {
    let c = channels.find(c => c.type === 4 && c.name.toLowerCase() === name.toLowerCase());
    if (!c) { c = await call(`/guilds/${guildId}/channels`, { method: "POST", body: { name, type: 4 } }, `make the “${name}” category`); channels.push(c!); }
    return c!;
  }
  return {
    call,
    findText,
    category,
    get channels() { return channels; },
    async load() {
      try { channels = await call(`/guilds/${guildId}/channels`, {}, "see the server"); }
      catch (e) {
        if (e instanceof DiscordError && e.status !== 401)
          throw new DiscordError(e.status, "", `The bot can't see the server (${e.status}). Check the DISCORD_GUILD_ID secret and that the bot was invited.`);
        throw e;
      }
    },
    // The list's channel, made in its category if it isn't there yet.
    async ensure(t: Tpl): Promise<{ channel: Chan; created: boolean }> {
      const found = findText(chanName(t));
      if (found) return { channel: found, created: false };
      const cat = await category(catName(t));
      const channel: Chan = await call(`/guilds/${guildId}/channels`,
        { method: "POST", body: { name: chanName(t), type: 0, parent_id: cat.id, topic: topicFor(t) } }, `make #${chanName(t)}`);
      channels.push(channel);
      return { channel, created: true };
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  // ---- cover image passthrough (only AnimeThemes' image host) ----
  const url = new URL(req.url);
  const cover = url.searchParams.get("cover");
  if (req.method === "GET" && cover) {
    let u: URL;
    try { u = new URL(cover); } catch { return json({ error: "Bad image link" }, 400); }
    if (u.protocol !== "https:" || !/\.r2\.dev$|(^|\.)animethemes\.moe$/.test(u.hostname)) return json({ error: "Not an AnimeThemes image" }, 400);
    const r = await fetch(u);
    if (!r.ok) return json({ error: "Image not found" }, 404);
    return new Response(r.body, { headers: { ...cors, "Content-Type": r.headers.get("Content-Type") ?? "image/jpeg", "Cache-Control": "public, max-age=86400" } });
  }

  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  // ---- who is asking ----
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const key = Deno.env.get("SUPABASE_ANON_KEY") ?? JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}").default;
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: { user } } = await sb.auth.getUser(token);
  if (!user) return json({ error: "Log in first." }, 401);

  const botToken = Deno.env.get("DISCORD_BOT_TOKEN"), guildId = Deno.env.get("DISCORD_GUILD_ID");
  if (!botToken || !guildId) return json({ error: "Discord posting isn't set up yet (DISCORD_BOT_TOKEN / DISCORD_GUILD_ID secrets are missing)." }, 500);
  const dc = guild(botToken, guildId);

  try {
    const form = await req.formData();

    // ---- admins: tidy the server's tier list channels ----
    if (form.get("action") === "sync") {
      const { data: admin } = await sb.rpc("is_admin");
      if (admin !== true) return json({ error: "Only admins can set up the Discord channels." }, 403);
      const { data: tpls, error } = await sb.from("templates").select("kind, num, name").eq("status", "official").not("num", "is", null);
      if (error) { console.error(error); return json({ error: "Couldn't read the official lists." }, 500); }
      const lists = (tpls as Tpl[]).map(t => ({ ...t, kind: kindOf(t.kind) }))
        .sort((a, b) => Object.keys(CHANNEL).indexOf(a.kind) - Object.keys(CHANNEL).indexOf(b.kind) || a.num - b.num);
      await dc.load();
      const created: string[] = [];
      for (const t of lists) { const r = await dc.ensure(t); if (r.created) created.push(r.channel.name); }
      // put every list's channel in its category, in number order (one request for all of them)
      const pos = new Map<string, number>(), moves: { id: string; parent_id: string; position: number; lock_permissions: boolean }[] = [];
      let moved = 0;
      for (const t of lists) {
        const ch = dc.findText(chanName(t))!, cat = await dc.category(catName(t));
        const position = pos.get(cat.id) ?? 0; pos.set(cat.id, position + 1);
        if (ch.parent_id !== cat.id) moved++;
        if (ch.parent_id !== cat.id || ch.position !== position)
          moves.push({ id: ch.id, parent_id: cat.id, position, lock_permissions: false });   // keeps the channel's own permissions
      }
      if (moves.length) await dc.call(`/guilds/${guildId}/channels`, { method: "PATCH", body: moves }, "move the channels");
      return json({ ok: true, created, moved, total: lists.length });
    }

    // ---- what is being posted ----
    const listId = String(form.get("list_id") ?? "");
    const partyId = String(form.get("party_id") ?? ""), playerKey = String(form.get("player") ?? "");
    const image = form.get("image");
    const username = async (id: string) => (await sb.from("profiles").select("username").eq("id", id).maybeSingle()).data?.username as string | undefined;
    const me = await username(user.id);
    if (!me) return json({ error: "Pick a username first." }, 400);

    let list: List, templateId: string | null, who: string, footer = "", markPosted: () => Promise<unknown>;
    if (partyId) {
      // a list from party mode: the host can post anyone's, a player can post their own
      const { data: party } = await sb.from("parties").select("id, host_id, template_id, state").eq("id", partyId).maybeSingle();
      const { data: pl } = await sb.from("party_players").select("key, name, user_id, picks, posted_at").eq("party_id", partyId).eq("key", playerKey).maybeSingle();
      if (!party || !pl) return json({ error: "Couldn't find that party list. It may have ended." }, 404);
      if (party.host_id !== user.id && pl.user_id !== user.id) return json({ error: "Only the host or that player can post this list." }, 403);
      if (pl.posted_at && Date.now() - new Date(pl.posted_at).getTime() < COOLDOWN_MS)
        return json({ error: "This list was just posted. Wait a minute before posting it again." }, 429);
      const st = party.state as { tiers: { n: string }[]; songs: (Song & { id: string })[] };
      const picks = (pl.picks ?? {}) as Record<string, string>;
      // the player's order within tiers ("~order": "id,id,…"); songs not in it keep the list's order, after the rest
      const order = new Map(String(picks["~order"] ?? "").split(",").filter(Boolean).map((id, i) => [id, i] as [string, number]));
      const rank = (s: { id: string }, i: number) => order.get(s.id) ?? order.size + i;
      const songs = (st.songs ?? []).map((s, i) => ({ s, k: rank(s, i) })).sort((a, b) => a.k - b.k).map(x => x.s);
      list = { name: "", tiers: st.tiers ?? [], songs: songs.map(s => ({ ...s, tier: picks[s.id] ?? "" })) };
      templateId = party.template_id;
      who = (pl.user_id && await username(pl.user_id)) || String(pl.name).slice(0, 40);
      if (pl.user_id !== user.id) footer = `Ranked in ${me}'s party`;
      markPosted = () => sb.from("party_players").update({ posted_at: new Date().toISOString() }).eq("party_id", partyId).eq("key", playerKey);
    } else {
      const { data: row } = await sb.from("tierlists").select("id, user_id, data, posted_at, template_id").eq("id", listId).maybeSingle();
      if (!row || row.user_id !== user.id) return json({ error: "Couldn't find that list in your account. Wait a moment and try again." }, 404);
      if (row.posted_at && Date.now() - new Date(row.posted_at).getTime() < COOLDOWN_MS)
        return json({ error: "This list was just posted. Wait a minute before posting it again." }, 429);
      list = row.data as List;
      templateId = row.template_id;
      who = me;
      markPosted = () => sb.from("tierlists").update({ posted_at: new Date().toISOString() }).eq("id", listId);
    }
    if (!templateId) return json({ error: "Only rankings of official numbered tier lists can be posted." }, 400);

    const { data: tpl } = await sb.from("templates").select("kind, num, name, status").eq("id", templateId).maybeSingle();
    if (!tpl || tpl.status !== "official" || tpl.num == null) return json({ error: "That tier list isn't official yet, so it can't be posted." }, 400);

    // ---- find #tierlist-N (or #ending-tierlist-N / #show-tierlist-N), making it if it's missing ----
    await dc.load();
    const { channel } = await dc.ensure(tpl as Tpl);

    // ---- send it ----
    // "Tierlist 1" stays as is; "Shonen bangers" becomes "Shonen bangers Tierlist".
    const name = /tier\s*-?\s*list/i.test(tpl.name) ? tpl.name.trim() : `${tpl.name.trim()} Tierlist`;
    const title = `**${md(who)}'s ${md(name)}**`;
    const hasImage = image instanceof File && image.size > 0 && image.size <= MAX_IMAGE_BYTES && image.type === "image/png";
    const payload = {
      content: title,
      allowed_mentions: { parse: [] },   // never ping anyone, whatever the song names say
      embeds: [{ description: tierText(list), color: 0xff4d3a, ...(footer ? { footer: { text: footer } } : {}),
        ...(hasImage ? { image: { url: "attachment://tierlist.png" } } : {}) }],
      attachments: hasImage ? [{ id: 0, filename: "tierlist.png" }] : [],
    };
    const out = new FormData();
    out.append("payload_json", JSON.stringify(payload));
    if (hasImage) out.append("files[0]", image as File, "tierlist.png");
    await dc.call(`/channels/${channel.id}/messages`, { method: "POST", body: out }, `post in #${channel.name}`);

    await markPosted();
    return json({ ok: true, channel: channel.name });
  } catch (e) {
    if (e instanceof DiscordError) return json({ error: e.message }, 502);
    console.error(e);
    return json({ error: "Something went wrong on the posting service." }, 500);
  }
});
