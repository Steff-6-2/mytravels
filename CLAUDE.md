# mytravels: working rules for every Claude Code session

Steff's own project **Travel Years**: a map of every place she travelled to since about 2011 (mostly Europe, a few times Africa). Not the Hub, not the Madeira hike map (`/home/steff/my-maps`): never mix them.

Read `README.md` first: what lives where, the data shape, and **how to enter what Steff tells in the chat** (`tools/travels.py`).

## Where it runs (built 19 Dec 2026)
- Code: `/home/steff/mytravels`, GitHub `Steff-6-2/mytravels` (private). Remote `git@github-mytravels:Steff-6-2/mytravels.git` (deploy key `~/.ssh/mytravels_deploy`, write access, works).
- Names: everything is **mytravels** without a dash (folder, GitHub, address, service). The Claude app entry is "My Travels (Steff)".
- Live at **https://mytravels.guideofmadeira.com** (password): nginx serves `public/`, `/api` goes to `server/app.py` (port 8791), run by `mytravels.service` as the user `mytravels`. `data/` is not in git; `/home` is in the nightly backup.

## Entering data
Steff mostly enters her travels by talking to Claude in the chat (voice to text). Follow the steps in `README.md`: read `show` first, keep her precision honest, ask instead of guessing, dry run, show her the list, apply. She can also add and fix things herself on the page (Add & edit).

## What Steff agreed (19 Dec 2026)
- Mockup: https://claude.ai/artifact/ELSWNpwAwSvG8Q5JpCoaqA (source here: `mockup.src.html`, the map outlines come from world-atlas countries-50m).
- Layers, filled in over time: 1 places & years (one pin per place with a ring, one slice per year: she likes it), 2 seasons & stays (precision per stay: year / season / months / exact dates), 3 flights (only years she knows; the others show as "not filled in", totals say "at least").
- Home is marked at **Bad Reichenhall, Germany**, but she lives a nomad life: flights go from any place to any place, entered by her.
- A password-protected link for friends comes later.

## How to work
Steff is not a developer: speak plainly and keep answers short. Laptop first, works on a phone. Commits as `Steff <Steff-6-2@users.noreply.github.com>` with the Co-Authored-By line, push to `main`. Check pages with Playwright (Chromium and WebKit, 1440×900 and 390×844) and close the browser.
