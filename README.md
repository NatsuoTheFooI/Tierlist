# OP/ED tier list

Rank anime openings and endings. Features:

The site has four tabs:

- **Official lists**: numbered song sets everyone ranks, in three categories: opening lists, ending lists, and show lists (every OP and ED from one show). Each list has **Rank it** and **Party** buttons.
- **My rankings**: your rankings. Tap a song, then a tier (or drag). Unranked songs play in a big player with tier buttons underneath; ranked songs play inside their card. **Post to Discord** has the bot post "(Username)'s (List name) Tierlist" in that list's channel, with a picture of the board. **More** has Start over, Find missing videos and Delete.
- **Party**: rank a list together (see section 6).
- **+ Create a list**: search AnimeThemes and build an opening, ending or show list, then suggest it as an official list (an admin approves it) or just rank it yourself. Drafts are kept in your browser.

Videos come from [AnimeThemes](https://animethemes.moe), a fan archive of anime OPs and EDs, and play right on the page. Hover a song to see its anime, which OP/ED it is, and the artist.

Without Supabase set up, the site only has your own lists, saved in your browser. Steps 3–6 add accounts, official lists, Discord posting and party mode.

## 1. Try it locally

Run a tiny server in this folder (on Windows, use `py` if `python` opens the Microsoft Store):

```
py -m http.server 8000
```

Then open http://localhost:8000

## 2. Put it online (free)

Pick one:
- **Netlify Drop:** go to app.netlify.com/drop and drag this folder in.
- **GitHub Pages:** push the folder to a repo, then go to Settings → Pages → deploy from your main branch.

## 3. Accounts (Supabase)

1. Create a free project at supabase.com.
2. Go to **SQL Editor → New query**, paste in all of `supabase.sql`, and click **Run**.
3. Go to **Authentication → URL Configuration**. Set **Site URL** to your site's address (like `https://you.github.io/opedtier/`) and add it under **Redirect URLs**. Add `http://localhost:8000` too if you test locally. Password-reset and confirmation emails link back here.
4. Decide on email confirmation, under **Authentication → Sign In / Providers → Email**:
   - **On** (the default): people must click a link in an email before they can log in. Supabase's built-in email sender only allows a few emails an hour, which is fine for a handful of friends.
   - **Off** (untick "Confirm email"): sign-up logs people straight in. Simpler for a private friend group, but anyone could sign up with an email that isn't theirs.
5. In `config.js`, fill in `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Both are under **Project Settings → API Keys** (use the publishable key, `sb_publishable_…`). **Never** put the secret / service_role key in `config.js`: the whole site is public.

People sign up with a username, email and password. The username is what shows on their Discord posts. The first time someone logs in, the lists already in their browser get uploaded to their account. After that, the account copy is the one that's used.

## 4. Official lists and admins

Official lists are numbered song sets that everyone ranks (the **Official lists** tab). There are three categories, each numbered on its own:

| Category | What's in it | Posts to |
|---|---|---|
| Opening lists | a set of openings | `#tierlist-1`, `#tierlist-2`, … |
| Ending lists | a set of endings | `#ending-tierlist-1`, … |
| Show lists | every opening and ending from one show | `#show-tierlist-1`, … |

Anyone logged in can suggest a list from **+ Create a list**. For a show list, pick **Show list** there and search for the show: it gathers every OP and ED from all of the show's seasons on AnimeThemes, with movies, OVAs, specials, spin-offs and repeats unticked so you can choose. Suggestions stay pending until an admin approves them, which gives them the next number in their category (the admin can also move a suggestion to a different category).

`import-lists.sql` holds the group's existing lists (opening lists 1–30, 33 and 36, and ending lists 1 and 2). Run it in the SQL Editor once; running it again updates them.

To make yourself an admin: sign up on the site, then run this in the Supabase SQL Editor with your username:

```sql
insert into public.admins (user_id) select id from public.profiles where username = 'YOURNAME';
```

Admins see a **Waiting for your approval** section on the Official lists tab, and an **Edit** button on each official list. Edit opens the list in the builder, where you can rename it, add or remove songs, or change (or clear) who suggested it. Its category and number stay the same, because they decide its Discord channel. After you save, everyone's ranking of that list updates the next time they open the site: tiers they already gave stay, new songs show up unranked, and removed songs disappear.

## 5. Post to Discord (bot)

A Discord bot posts each finished ranking in that list's channel: opening list #1 goes to `#tierlist-1`, ending list #1 to `#ending-tierlist-1`, show list #1 to `#show-tierlist-1`, and so on. The bot finds the channel by name, ignoring dashes and capitals (`tierlist-1`, `tier-list-1` and `tierlist1` all work).

The bot also looks after the channels. When an admin approves a list, it makes that list's channel in the category **Opening Tierlists**, **Ending Tierlists** or **Show Tierlists**, and makes the category if it's missing. A category holds at most 50 channels, so lists 51–100 go in "Opening Tierlists 2", and so on. Admins also get a **Discord channels** button on the Official lists tab. It makes any missing channels and moves each list's existing channel into its category, in number order, keeping its messages and permissions. The bot doesn't run anywhere: a small Supabase **Edge Function** sends each post using the bot's token, which stays secret in Supabase. Only logged-in users can post, and each ranking can be posted at most once a minute.

1. **Create the bot.** Go to discord.com/developers/applications → **New Application** (name it e.g. "Tierlist Bot"; give it an icon). Open **Bot** → **Reset Token** → copy the token. Treat it like a password.
2. **Invite it.** Open **OAuth2 → URL Generator**. Tick the scope **bot**, then the permissions **Manage Channels**, **View Channels**, **Send Messages**, **Embed Links** and **Attach Files**. Open the generated link and add the bot to your server.
3. **Get your server ID.** In Discord, turn on **User Settings → Advanced → Developer Mode**, then right-click your server icon → **Copy Server ID**.
4. **Store both in Supabase.** Go to **Edge Functions → Secrets** and add `DISCORD_BOT_TOKEN` (the token) and `DISCORD_GUILD_ID` (the server ID).
5. **Deploy the function.** Go to **Edge Functions → Deploy a new function → Via Editor**. Name it exactly `post-tierlist`, replace the sample code with everything in `supabase/functions/post-tierlist/index.ts`, and click **Deploy function**. (If you change that file later, open the function and click **Deploy updates**.)

The **Post to Discord** button then shows a preview of the picture and posts it with the title "(Username)'s (List name) Tierlist" and each tier written out underneath. Unranked songs are left out. If a channel is private, give the bot's role access to it.

## 6. Party mode

Party mode is for ranking a list together on a call. The host's screen plays each song (share it on Discord), and every player gets a tier for it.

- **Host:** press **Party** on an official list (or pick one in the Party tab). You get a 5-letter party code. Use **Next →**, the numbered buttons or the ← → keys to change the song. Under **Players**, click a tier for anyone. **Add player** adds someone by name; link their account (their username on this site) so their Discord post uses it.
- **Friends with an account** can type the code into the Party tab and click their own tiers on their own device. The song follows the host; they see the cover, or press **Play here too** to play it themselves.
- When a song has everyone's tier, the **Group** tier (the average) shows under it. **Boards** shows each player's list so far and the group average.
- **Post to Discord** (host) posts each player's list as its own message, "(Name)'s Tierlist 1", in the list's channel, noting "Ranked in (host)'s party". Players without a linked account post under the name the host typed. Players can post their own list too, and **Save mine to My rankings** copies your picks into your own rankings.
- Parties are saved, so a refresh or a dropped connection doesn't lose anything. **End party** deletes it and everyone's picks. Your recent parties are listed in the Party tab.

Party mode needs the party tables from `supabase.sql` (run it again after updating; it's safe to re-run) and the latest `post-tierlist` function for posting.

## Videos

Videos come from the AnimeThemes API (graphql.animethemes.moe). It needs no key and allows 90 requests a minute. The site stores each song's AnimeThemes theme (like `kimetsu_no_yaiba` / `OP1`), so if AnimeThemes renames a video file, the site looks up the new link by itself. For a song with the wrong video, select it and use **Pick video**.

## Keyboard (desktop)

- **Tab** to a song, then **Enter** to select it.
- With a song selected, press **S / A / B / C / D / F** to drop it into that tier.
- **P** plays the focused song.
- **Esc** deselects.
