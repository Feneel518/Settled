# Settled

A bright island strategy board game for 2 to 4 players. Settle the island, collect
wood, brick, sheep, wheat and ore, trade hard, and reach the glory target first.

## What is in it

- Play against computer rivals (easy, medium, hard)
- Pass and play on one screen
- Online rooms with a 5-letter code or invite link, bots to fill empty seats, chat,
  an optional turn timer, and rejoin after a dropped connection
- Full rules: setup, dice, bandit, bank and harbour trades, player trades with
  counter-offers, action cards, Longest Road, Largest Army
- House rules: 8, 10 or 12 glory, balanced dice, merciful bandit, bigger hands
- A 3D island with animated sea, painted cards and sound made in the browser
- Works on desktop, and on phones held either way

## The single-file version

Open `dist/settled.html` in a modern browser. It needs no server and no network. It
has the computer and pass-and-play modes. Online play needs the server below.

## Run it on your computer

You need Node.js 22.18 or newer.

```sh
npm install
npm run build
npm start            # http://localhost:3000
```

To play with someone on the same Wi-Fi, give them `http://<your-computer's-IP>:3000`.

## Put it online

The game is one Node process that serves the page and the WebSocket rooms, so any
host that keeps a process running and allows WebSockets will do (for example Render,
Railway, Fly.io or a small VPS).

- Build command: `npm ci && npm run build`
- Start command: `npm start`
- Port: read from the `PORT` environment variable (default 3000)
- Health check: `/health`

Or with Docker:

```sh
docker build -t settled .
docker run -p 3000:3000 settled
```

Serve it over HTTPS in public (the hosts above do this for you). Rooms live in
memory: restarting the server ends the games in progress, and running more than one
copy of the server would split the rooms between them.

## Work on it

```sh
npm run dev          # build, then start the server
npm run typecheck
npm test             # rules, 600 computer-only games, and online play over WebSockets
```

| Folder | What lives there |
| --- | --- |
| `src/engine` | The rules. Pure functions, seeded randomness, per-player views |
| `src/bot` | Computer players. They see only what a person in that seat would see |
| `src/server` | HTTP and WebSocket rooms. The server holds the only full copy of a game |
| `src/client/scene` | The 3D island, sea and pieces (three.js, all built in code) |
| `src/client/ui` | Menus, game screen and dialogs (Preact) |
| `src/client/art` | The ten card paintings |
| `tests` | Rules and server tests |

## Credits and rights

- Fonts: Fredoka and Nunito, under the SIL Open Font License.
- Card paintings: generated for this game with ElevenLabs image generation. Check the
  terms of your ElevenLabs plan before using them commercially.
- The name, art, board graphics, code and rules text are made for this project. It
  plays like well-known hex trading games and is not affiliated with any of them.
- "Settled" has not had a trademark search. Do one before launching publicly or
  spending money on the name.
