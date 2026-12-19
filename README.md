# Travel Years (mytravels)

Steff's map of every place she travelled to since about 2011. Live at **https://mytravels.guideofmadeira.com** (password).

## What lives where
- `public/`: the page (`index.html`, `app.js`, `app.css`) and the country outlines `geo.json` (made by `tools/build_geo.py` from world-atlas 2.0.2 `countries-50m.json`). nginx serves these straight from here, so a saved change is live at once.
- `server/app.py`: the server part (Python standard library only), on 127.0.0.1:8791, run by `mytravels.service` as the user `mytravels`. Sign-in, load/save, place search (OpenStreetMap Nominatim), backup download. After changing it: `sudo systemctl restart mytravels`.
- `server/store.py`: the data shape, the checks, and saving (lock file, backup first, version stamp). Used by the server and by the tool below.
- `tools/travels.py`: **how Claude enters what Steff says in the chat** (see below).
- `tools/mytravels.service`, `tools/nginx-mytravels.conf`: copies of what is installed in `/etc/systemd/system/` and `/etc/nginx/sites-available/`. The certificate is certbot's (renews by itself).
- `data/` (not in git, owned by `mytravels`): `travels.json`, `backups/` (last 100 versions), `auth.json` (password hash), `secret.key`. Don't print `auth.json` or `secret.key`. `/home` is in the nightly `hub-backup`.

## The data
Places (`id`, `name`, `country`, `lat`, `lon`, optional `color` for Layer 2, `note`), stays (a place plus how exact: `year` / `season` / `months` / `dates`), flights (`from`, `to`, `year`, optional `month`, `date` or `season`), `home` (a place id, Bad Reichenhall) and `flightYears` (years whose flights are all entered; the others count as "at least"). Full description at the top of `server/store.py`.

Winter of a year means December of that year to February of the next ("Winter 2025–26" is `"year": 2025, "season": "winter"`).

## Entering what Steff tells in the chat
Steff prefers talking (voice to text) to typing in forms. Turn what she says into changes and apply them:

```
sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py show                 # what's there, year by year, with ids
sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py places               # places with ids and coordinates
sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py find "Porto Moniz"   # coordinates from OpenStreetMap
sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py apply changes.json --dry-run
sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py apply changes.json
```
`apply` takes a JSON list of changes (the kinds are listed in `tools/travels.py --help`); all or nothing, backup first. Put `changes.json` in the scratchpad (it must be readable by `mytravels`, e.g. `chmod 644`, or pipe it in with `apply -`).

How to work with her words:
1. Read `show` first, so places she already has are reused (same spelling) and nothing is entered twice.
2. Write down only what she said. Choose the precision honestly: "sometime in 2014" is `year`, "the summer" is `season`, "January to March" is `months`, days only if she gives days. Don't invent dates, flights or places.
3. A place: a city, island or region, whatever she names. Use `find` for coordinates and the country; if it's ambiguous, ask.
4. Flights only when she mentions them. Mark a year complete (`flightYears`) only when she says all of that year's flights are in.
5. Do a `--dry-run`, then give her a short readable list of what you'll add (place, when, how exact), and apply once it's right. Afterwards one line: what was added, and to look at the map.
6. If something isn't clear (which year? which Santa Cruz?), ask in one short question instead of guessing.

The page notices changes made this way: it reloads the newest data when its tab comes back into view, and a save from the page never overwrites a change made meanwhile (it fetches the newest and does the change again).
