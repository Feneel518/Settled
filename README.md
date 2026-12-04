# Settled

A bright island strategy board game for 2 to 4 players. Settle the island, collect
wood, brick, sheep, wheat and ore, trade hard, and reach the glory target first.

## What is in it

- Play against computer rivals (easy, medium, hard)
- Pass and play on one screen
- Online rooms with a 5-letter code or invite link, quick play and a list of open
  rooms, bots to fill empty seats, chat, an optional turn timer, and rejoin after a
  dropped connection
- Google sign-in, ratings, all-time and weekly leaderboards, player profiles with
  game history, and account deletion
- Full rules: setup, dice, bandit, bank and harbour trades, player trades with
  counter-offers, action cards, Longest Road, Largest Army
- House rules: 8, 10 or 12 glory, balanced dice, merciful bandit, bigger hands
- A clear top-down map (the default) or a 3D island with an animated sea
- Flat, bright card art and sound, all made in code
- Works on desktop, and on phones held either way

## The single-file version

`npm run build` also writes `dist/settled.html`. Open it in a modern browser: it
needs no server and no network. It has the computer and pass-and-play modes.

## Run it on your computer

You need Node.js 22.18 or newer.

```sh
npm install
npm run build
npm start            # http://localhost:3000
```

With nothing else set up, online rooms work and are kept in memory. To play with
someone on the same Wi-Fi, give them `http://<your-computer's-IP>:3000`.

## Settings

| Variable | What it turns on |
| --- | --- |
| `DATABASE_URL` | Postgres. Rooms survive restarts, and the leaderboard can exist. `POSTGRES_URL`, `STORAGE_DATABASE_URL` and `STORAGE_URL` are also read |
| `NEON_AUTH_BASE_URL` | Google sign-in through Neon Auth (needs `DATABASE_URL`) |
| `NEON_REALTIME_URL`, `NEON_REALTIME_SECRET` | Moves are pushed to browsers through Neon Realtime. Without them browsers ask the server about once a second |
| `PORT` | Port for `npm start` (default 3000) |

Settled creates its own tables the first time it uses the database. Keep
`DATABASE_URL` and `NEON_REALTIME_SECRET` secret.

## Put it online with Vercel and Neon

1. In Neon, create a project, enable **Auth** (Google) and **Realtime**. Pick the
   Singapore region, or change `regions` in `scripts/build.mjs` to match yours.
   Turn off email and password sign-in: the game only uses Google.
2. In Vercel, import this repository. `vercel.json` already holds the build settings.
3. Add the variables above to the Vercel project. Use Neon's pooled connection
   string for `DATABASE_URL`.
4. In Neon Auth, add your site's address (for example `https://example.vercel.app`)
   to the trusted domains. Sign-in fails from addresses that are not listed.
5. Redeploy.

`/health` reports whether accounts, sign-in and live updates are on.

### Before inviting strangers: your own Google sign-in

Neon's shared Google credentials are for development: Google shows Neon's name on
the consent screen. For real players:

1. In [Google Cloud Console](https://console.cloud.google.com/auth/clients), create an
   OAuth client of type **Web application**.
2. Add this authorised redirect URI: `<NEON_AUTH_BASE_URL>/callback/google`
3. Fill in the consent screen (app name, support email, your site, and
   `<your site>/privacy` as the privacy policy), then publish it.
4. In the Neon Console, open Auth, configure the Google provider and paste the
   client ID and secret.

## Other hosts

`npm start` is an ordinary Node web server, so it also runs on Render, Railway,
Fly.io, a small VPS or Docker:

```sh
docker build -t settled .
docker run -p 3000:3000 -e DATABASE_URL=... settled
```

Serve it over HTTPS in public. Sign-in cookies require it. Without a database, run
only one copy of the server, because rooms live in its memory.

## Work on it

```sh
npm run dev          # build, then start the server
npm run typecheck
npm test             # rules, computer-only games, and online play over HTTP
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/settled_test npm test
```

The second form also tests accounts, ratings and rooms against a real Postgres. It
empties Settled's tables in that database, so never point it at real data.

| Folder | What lives there |
| --- | --- |
| `src/engine` | The rules. Pure functions, seeded randomness, per-player views |
| `src/bot` | Computer players. They see only what a person in that seat would see |
| `src/server` | Rooms, accounts, sign-in and the web requests. The server holds the only full copy of a game |
| `src/client/flat` | The top-down map, drawn as SVG |
| `src/client/scene` | The 3D island, sea and pieces (three.js, all built in code) |
| `src/client/ui` | Menus, game screen, leaderboard and dialogs (Preact) |
| `src/client/art.ts`, `src/client/theme.ts` | Card faces, icons and colours, drawn as vectors |
| `tests` | Rules, server and database tests |

## How online play works

Browsers send requests over HTTPS. The server loads the room, applies the move,
lets bots and clocks catch up, and saves what each seat may now see. Hidden cards
never leave the server. With Neon Realtime, each browser watches only its own
seat's row; the permit for that is sealed to that one query.

## Credits and rights

- Fonts: Fredoka and Nunito, under the SIL Open Font License.
- The name, art, board graphics, code and rules text are made for this project. It
  plays like well-known hex trading games and is not affiliated with any of them.
- "Settled" has not had a trademark search. Do one before launching publicly or
  spending money on the name.
