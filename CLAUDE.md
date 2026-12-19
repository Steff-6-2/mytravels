# my-travels: working rules for every Claude Code session

Steff's own project **Travel Years**: a map of every place she travelled to since about 2011 (mostly Europe, a few times Africa). Not the Hub, not the Madeira hike map (`/home/steff/my-maps`): never mix them.

## Where it runs (to be built)
- Code: `/home/steff/my-travels`, GitHub `Steff-6-2/mytravels` (private). Remote `git@github-my-travels:Steff-6-2/mytravels.git` (deploy key `~/.ssh/my-travels_deploy`, write access, works).
- Address: **https://mytravels.guideofmadeira.com**. The A record points to this server (159.173.139.209). Still to do: nginx server block, certificate, its own service user and systemd service, `data/` outside git and in the nightly backup, password login. Build it like my-maps (Python standard library, `public/` + `/api`).

## What Steff agreed (19 Dec 2026)
- Mockup: https://claude.ai/artifact/ELSWNpwAwSvG8Q5JpCoaqA (source here: `mockup.src.html`, the map outlines come from world-atlas countries-50m).
- Layers, filled in over time: 1 places & years (one pin per place with a ring, one slice per year: she likes it), 2 seasons & stays (precision per stay: year / season / months / exact dates), 3 flights (only years she knows; the others show as "not filled in", totals say "at least").
- Home is marked at **Bad Reichenhall, Germany**, but she lives a nomad life: flights go from any place to any place, entered by her.
- A password-protected link for friends comes later.

## How to work
Steff is not a developer: speak plainly and keep answers short. Laptop first, works on a phone. Commits as `Steff <Steff-6-2@users.noreply.github.com>` with the Co-Authored-By line, push to `main`. Check pages with Playwright (Chromium and WebKit, 1440×900 and 390×844) and close the browser.
