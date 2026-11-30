# Niu Board

A fast Kanban board for [Vikunja](https://vikunja.io), on the phone and the laptop, made to work with an AI
teammate (Claude): the column says whose turn it is, and the AI's notes, questions and live status show on the cards.

**Every function, with pictures: [MANUAL.md](MANUAL.md).**

- Plain browser modules, no build step: serve `web/` and it runs.
- Works with any Vikunja (it only calls Vikunja's API with your own login).
- Installable as an app (PWA), works offline from its last copy, shares from Android into a task.
- Task windows, a "Your turn" queue, Markdown files, repeat and chain timers, history, search.

![The board](web/manual/img/board.png)

<p><img src="web/manual/img/phone-board.png" width="260" alt="On the phone"> <img src="web/manual/img/task.png" width="560" alt="A task"></p>

## Quick start (Docker)

Runs Vikunja and the board together; needs Docker with Compose.

1. `cp .env.example .env`, then put a long random text in `VIKUNJA_SECRET` (`openssl rand -hex 32`).
2. `docker compose up -d`
3. Make your account in Vikunja: http://localhost:3456 (sign up).
4. Open the board: http://localhost:8080 and log in with that account.

Ports, time zone and sign-up are in `.env`. On a server with a domain, set `BOARD_SITE` (the board then gets
HTTPS by itself) and publish ports 80 and 443: see the end of `.env.example`. Over plain http (other than
`localhost`) the board works, but the browser turns off the fingerprint login, installing it as an app and the
offline copy.

Update: `docker compose pull && docker compose up -d`. Your tasks stay in the Docker volumes.

## Next to your own Vikunja

1. Have a Vikunja server (v0.24 or newer).
2. Copy `web/` to your web server and serve it on an address where `/api/*` goes to Vikunja:
   see `Caddyfile.example`. The board must share the address with Vikunja's API, for the login and the attachments.
3. Edit `web/js/config.js`: the board's and Vikunja's addresses, the AI's Vikunja login, time zones.
4. Open the address and log in with your Vikunja account.

## The columns

The board reads columns by name: `To-Do`, `Claude_Plan`, `Claude_Do`, `Doing`, `Claude_Done`, `Done`, plus
`Recurrent/Planned` for dated and repeating cards. Other names show as ordinary columns.

## The AI side

The Claude features (live status of a working card, the queue, answering its questions from the board, the
Advisor, push, task history) talk to optional server routes (`/status`, `/queue`, `/answer`, `/advisor`, …).
Without them the board is a plain Kanban board: each feature hides itself when its route answers 404.
The server part ("Claude bridge") is not in this repository yet.

## Tests

```
cd tests && npm install && cd ..
node tests/run.js
```

Unit checks and a desktop and phone flow in headless Chromium on a fake API (no network). Needs Playwright.

## License

Copyright © 2026 NiuSystems OÜ.

The Niu Board is free software under the **GNU Affero General Public License v3.0 only** (AGPL-3.0-only), see
`LICENSE`: you may use, change and share it, and if you run a changed version for others over a network, you must
offer them its source code.

A **commercial license** without the AGPL's conditions is available from NiuSystems OÜ: ask in an issue.
Contributions: see `CONTRIBUTING.md`.

Vikunja is a separate project under its own license (AGPL-3.0). Inside `web/`: the Lato font (SIL Open Font
License 1.1, see `web/fonts/OFL.txt`) and [marked](https://github.com/markedjs/marked) (MIT).
