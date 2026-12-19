"""
Travel Years: reading, checking and saving travels.json. Used by the web server (server/app.py)
and by the command line tool for Claude (tools/travels.py), so both write the same way:
one at a time (a lock file), a backup of the old version first, and a new version stamp.

The data shape (data/travels.json):
{
  "version": 1,
  "saved": "2026-12-19T20:00:00.123456+00:00",   # version stamp, changes on every save
  "home": "bad-reichenhall",                      # id of the place marked as home
  "places":  [{"id", "name", "country", "lat", "lon", "color"?, "note"?}],
  "stays":   [{"id", "place", "q", "year"?, "season"?, "from"?, "to"?, "via"?, "note"?}],
              # "via": how she got there when not by plane, e.g. "van road trip, ferry on 20 May"
  "flights": [{"id", "from", "to", "year", "month"? | "date"? | "season"?, "note"?}],
  "flightYears": [2023, 2024]                     # years whose flights are all filled in
}
A stay's "q" says how exact it is:
  year    only the year:            "year": 2014
  season  a season of a year:       "year": 2019, "season": "spring"|"summer"|"autumn"|"winter"
                                    (winter 2019 = Dec 2019 to Feb 2020)
  months  from month to month:      "from": "2021-01", "to": "2021-03"
  dates   exact days:               "from": "2021-11-14", "to": "2022-03-20" ("to" may be missing: still there)
"""
import fcntl
import json
import os
import re
import secrets
import shutil
import unicodedata
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("MTV_DATA", ROOT / "data"))
FILE = "travels.json"
KEEP_BACKUPS = 100
SEASONS = ("spring", "summer", "autumn", "winter")
QS = ("year", "season", "months", "dates")
COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
YM = re.compile(r"^(\d{4})-(\d{2})$")
YMD = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")


class Bad(ValueError):
    pass


def empty():
    return {"version": 1, "saved": None, "home": None, "places": [], "stays": [], "flights": [], "flightYears": []}


def load() -> dict:
    try:
        d = json.loads((DATA / FILE).read_text("utf-8"))
    except FileNotFoundError:
        return empty()
    base = empty()
    base.update(d)
    return base


def slug(name: str, taken) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")[:40] or "place"
    out, n = s, 2
    while out in taken:
        out, n = f"{s}-{n}", n + 1
    return out


def new_id(prefix: str) -> str:
    return prefix + secrets.token_hex(4)


def _year(v, what):
    if not isinstance(v, int) or not 1950 <= v <= 2100:
        raise Bad(f"{what}: the year is not right.")
    return v


def _text(v, n=500):
    return str(v or "").strip()[:n]


def check(d: dict) -> dict:
    """Checks everything and returns a clean copy; raises Bad with a plain message."""
    if not isinstance(d, dict):
        raise Bad("The data could not be read.")
    out = empty()
    ids = set()
    for p in d.get("places") or []:
        if not isinstance(p, dict) or not ID.match(str(p.get("id", ""))) or p["id"] in ids:
            raise Bad("A place has no proper id.")
        name = _text(p.get("name"), 120)
        if not name:
            raise Bad("A place has no name.")
        try:
            lat, lon = float(p["lat"]), float(p["lon"])
        except (KeyError, TypeError, ValueError):
            raise Bad(f"{name}: where it is on the map is missing.")
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise Bad(f"{name}: where it is on the map is not right.")
        q = {"id": p["id"], "name": name, "country": _text(p.get("country"), 80), "lat": round(lat, 5), "lon": round(lon, 5)}
        if p.get("color"):
            if not COLOR.match(str(p["color"])):
                raise Bad(f"{name}: the colour is not right.")
            q["color"] = p["color"].lower()
        if _text(p.get("note")):
            q["note"] = _text(p.get("note"))
        ids.add(p["id"])
        out["places"].append(q)
    names = {p["id"]: p["name"] for p in out["places"]}
    if d.get("home") is not None and d.get("home") not in ids:
        raise Bad("Home is not one of the places.")
    out["home"] = d.get("home")
    sids = set()
    for s in d.get("stays") or []:
        if not isinstance(s, dict) or not s.get("id") or s["id"] in sids:
            raise Bad("A stay has no proper id.")
        if s.get("place") not in ids:
            raise Bad("A stay belongs to a place that doesn't exist.")
        what = f"Stay in {names[s['place']]}"
        q = s.get("q")
        if q not in QS:
            raise Bad(f"{what}: how exact it is is missing.")
        t = {"id": str(s["id"])[:40], "place": s["place"], "q": q}
        if q in ("year", "season"):
            t["year"] = _year(s.get("year"), what)
            if q == "season":
                if s.get("season") not in SEASONS:
                    raise Bad(f"{what}: the season is not right.")
                t["season"] = s["season"]
        else:
            rx = YM if q == "months" else YMD
            a, b = str(s.get("from") or ""), str(s.get("to") or "")
            if not rx.match(a) or (b and not rx.match(b)) or (q == "months" and not b):
                raise Bad(f"{what}: the {'months' if q == 'months' else 'dates'} are not right.")
            try:
                for v in (a, b):
                    if v:
                        datetime.strptime(v, "%Y-%m" if q == "months" else "%Y-%m-%d")
            except ValueError:
                raise Bad(f"{what}: a date does not exist.")
            if b and b < a:
                raise Bad(f"{what}: it ends before it starts.")
            _year(int(a[:4]), what)
            t["from"] = a
            if b:
                t["to"] = b
        if _text(s.get("via")):
            t["via"] = _text(s.get("via"), 200)
        if _text(s.get("note")):
            t["note"] = _text(s.get("note"))
        sids.add(t["id"])
        out["stays"].append(t)
    fids = set()
    for f in d.get("flights") or []:
        if not isinstance(f, dict) or not f.get("id") or f["id"] in fids:
            raise Bad("A flight has no proper id.")
        if f.get("from") not in ids or f.get("to") not in ids:
            raise Bad("A flight goes from or to a place that doesn't exist.")
        what = f"Flight {names[f['from']]} → {names[f['to']]}"
        g = {"id": str(f["id"])[:40], "from": f["from"], "to": f["to"], "year": _year(f.get("year"), what)}
        if f.get("date"):
            m = YMD.match(str(f["date"]))
            if not m or int(m[1]) != g["year"]:
                raise Bad(f"{what}: the date is not right.")
            g["date"] = f["date"]
            g["month"] = int(m[2])
        elif f.get("month") not in (None, ""):
            if not isinstance(f["month"], int) or not 1 <= f["month"] <= 12:
                raise Bad(f"{what}: the month is not right.")
            g["month"] = f["month"]
        elif f.get("season"):
            if f["season"] not in SEASONS:
                raise Bad(f"{what}: the season is not right.")
            g["season"] = f["season"]
        if _text(f.get("note")):
            g["note"] = _text(f.get("note"))
        fids.add(g["id"])
        out["flights"].append(g)
    years = d.get("flightYears") or []
    out["flightYears"] = sorted({_year(y, "Flights filled in") for y in years})
    out["saved"] = d.get("saved")
    return out


@contextmanager
def locked():
    DATA.mkdir(mode=0o750, exist_ok=True)
    with open(DATA / ".lock", "a") as fh:
        fcntl.flock(fh, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fh, fcntl.LOCK_UN)


def save(d: dict, base=None) -> dict:
    """Checks and writes. With base: refuses (returns None) if the file was saved since base."""
    clean = check(d)
    with locked():
        cur = DATA / FILE
        if base is not None and cur.exists() and load().get("saved") != base:
            return None
        if cur.exists():
            bdir = DATA / "backups"
            bdir.mkdir(mode=0o750, exist_ok=True)
            shutil.copy2(cur, bdir / f"travels-{datetime.now():%Y%m%d-%H%M%S-%f}.json")
            old = sorted(bdir.glob("travels-*.json"))
            for f in old[: max(0, len(old) - KEEP_BACKUPS)]:
                f.unlink()
        clean["saved"] = datetime.now(timezone.utc).isoformat(timespec="microseconds")
        tmp = cur.with_name(cur.name + f".tmp{secrets.token_hex(4)}")
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(clean, fh, ensure_ascii=False, indent=1)
            fh.flush()
            os.fsync(fh.fileno())
        os.chmod(tmp, 0o640)
        os.replace(tmp, cur)
    return clean
