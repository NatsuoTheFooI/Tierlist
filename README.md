# OP/ED tier list

Rank anime openings and endings. Features:

- Multiple tier lists, which you can create, rename, delete, import and export
- Videos come from [AnimeThemes](https://animethemes.moe), a fan archive of anime OPs and EDs, and play right on the page. Double-click a thumbnail or hit the ▶ button
- Search AnimeThemes by song, anime or artist to add songs, with cover art and a preview
- "Find videos" matches every song in a list to its AnimeThemes video automatically. For any it misses, select the song and use "Pick video"
- Songs can also keep a YouTube link as a backup, which plays if a song has no AnimeThemes video
- Hover a song to see its anime, which OP/ED it is, and the artist
- Log in with Discord, and your ratings are saved to your account (via Supabase)
- Blind mode, where you rate a song by ear with the title and video hidden
- Versus mode, where you pick the better song of two and the scores turn into tiers

With no setup, it already works and saves to your browser. The steps below add accounts.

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

## 3. Accounts + Discord login (Supabase)

1. Create a free project at supabase.com.
2. Go to SQL Editor → New query, paste in `supabase.sql`, and click Run.
3. Go to discord.com/developers/applications → New Application → OAuth2.
   - Add this redirect: `https://YOUR-PROJECT.supabase.co/auth/v1/callback`
   - Copy the Client ID and Client Secret.
4. In Supabase, go to Authentication → Sign In / Providers → Discord. Turn it on and paste the ID and secret.
5. In Supabase, go to Authentication → URL Configuration. Set Site URL to your site's address and add it under Redirect URLs. Add `http://localhost:8000` too if you test locally.
6. In `config.js`, fill in `SUPABASE_URL` and `SUPABASE_ANON_KEY`. You'll find both under Project Settings → API.

The first time someone logs in, the lists already in their browser get uploaded to their account. After that, the account copy is the one that's used.

## Videos

Videos come from the AnimeThemes API (graphql.animethemes.moe). It needs no key and allows 90 requests a minute, so "Find videos" works through a list at about one song a second. The site stores each song's AnimeThemes theme (like `kimetsu_no_yaiba` / `OP1`), so if AnimeThemes renames a video file, the site looks up the new link by itself.

## Importing old tier lists

Click Import and paste your list in. These formats all work:

```
S: Gurenge (Demon Slayer OP 1), Unravel (Tokyo Ghoul OP)
A tier - Naruto ED1 - Wind
B | Kick Back by Kenshi Yonezu (Chainsaw Man OP)
```

- A YouTube link anywhere on a song gets picked up as a backup.
- After importing, hit "Find videos" to match the songs on AnimeThemes.
- Lines with no tier go to Unranked.
- Tier names that aren't S–F get their own row.
- JSON backups from the Export button also import.

## Keyboard (desktop)

- **Tab** to a song, then **Enter** to select it.
- With a song selected, press **S / A / B / C / D / F** to drop it into that tier.
- **P** plays the focused song.
- **Esc** deselects.
