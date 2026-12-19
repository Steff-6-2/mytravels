#!/usr/bin/env python3
"""
Travel Years: the command line tool for Claude, to enter what Steff tells in the chat.
Run it as the service user, so the files keep their owner:

  sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py show            # year by year, readable
  sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py places          # places with their ids
  sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py find "Funchal"  # look a place up (OpenStreetMap)
  sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py apply changes.json [--dry-run]
  sudo -u mytravels python3 /home/steff/mytravels/tools/travels.py json            # everything, raw

`apply` takes a list of changes (a file, or - for stdin). All or nothing; a backup is kept first.
Places can be named by id or by name. Changes run in order, so add a place before its stays.
  {"op": "place", "name": "Funchal", "country": "Portugal", "lat": 32.65, "lon": -16.91, "color": "#17875a"}
        adds a place; with "id" (or a name that exists) it changes that place instead
  {"op": "stay", "place": "Funchal", "q": "year", "year": 2014}
  {"op": "stay", "place": "Funchal", "q": "season", "year": 2019, "season": "winter"}   # Dec 2019 - Feb 2020
  {"op": "stay", "place": "Funchal", "q": "months", "from": "2021-01", "to": "2021-03"}
  {"op": "stay", "place": "Funchal", "q": "dates", "from": "2021-11-14", "to": "2022-03-20", "via": "van road trip", "note": "..."}
        ("via": how she got there when not by plane; shown on the line before this stay in Journeys)
        adds a stay; with "id" it replaces that stay's fields (q, year, season, from, to, note, place)
  {"op": "flight", "from": "Munich", "to": "Funchal", "year": 2023, "month": 11}   # or "date": "2023-11-18", or "season": "spring"
        add "back": true for the return flight too (same month unless "backMonth"/"backDate" given)
  {"op": "delete", "id": "s1a2b3c4"}           # a stay, a flight, or a place nothing uses any more
  {"op": "home", "place": "Bad Reichenhall"}
  {"op": "flightYears", "add": [2023], "remove": [2019]}   # years whose flights are all filled in
"""
import json
import sys
import urllib.error
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
import store  # noqa: E402

MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split()


def when(s):
    q = s["q"]
    if q == "year":
        return f"sometime in {s['year']}"
    if q == "season":
        y = s["year"]
        return f"{s['season'].title()} {y}" + (f"–{str(y + 1)[2:]}" if s["season"] == "winter" else "")
    a, b = s["from"], s.get("to")
    if q == "months":
        fa = f"{MON[int(a[5:7]) - 1]} {a[:4]}"
        return fa if a == b else f"{fa} – {MON[int(b[5:7]) - 1]} {b[:4]}"
    fa = f"{int(a[8:])} {MON[int(a[5:7]) - 1]} {a[:4]}"
    return f"since {fa}" if not b else f"{fa} – {int(b[8:])} {MON[int(b[5:7]) - 1]} {b[:4]}"


def years_of(s):
    if s["q"] == "year":
        return [s["year"]]
    if s["q"] == "season":
        return [s["year"], s["year"] + 1] if s["season"] == "winter" else [s["year"]]
    a = int(s["from"][:4])
    b = int(s["to"][:4]) if s.get("to") else a
    return list(range(a, b + 1))


def sort_key(s):
    if s["q"] in ("year", "season"):
        return f"{s['year']}-{dict(spring='03', summer='06', autumn='09', winter='12').get(s.get('season'), '00')}"
    return s["from"]


def find_place(d, ref):
    if ref is None:
        raise store.Bad("A place is missing.")
    r = str(ref).strip().lower()
    for p in d["places"]:
        if p["id"] == r:
            return p
    hits = [p for p in d["places"] if p["name"].lower() == r]
    if len(hits) == 1:
        return hits[0]
    if len(hits) > 1:
        raise store.Bad(f'"{ref}" is the name of more than one place: use its id ({", ".join(p["id"] for p in hits)}).')
    raise store.Bad(f'No place "{ref}" yet: add it first with {{"op": "place", ...}}.')


def apply(d, ops):
    log = []
    for o in ops:
        op = o.get("op")
        if op == "place":
            p = None
            if o.get("id"):
                p = find_place(d, o["id"])
            else:
                same = [x for x in d["places"] if x["name"].lower() == str(o.get("name", "")).strip().lower()]
                p = same[0] if len(same) == 1 else None
            if p is None:
                p = {"id": store.slug(o.get("name", ""), {x["id"] for x in d["places"]})}
                d["places"].append(p)
                log.append(f"+ place {o.get('name')} ({p['id']})")
            else:
                log.append(f"~ place {p['name']} ({p['id']})")
            for k in ("name", "country", "lat", "lon", "color", "note"):
                if k in o:
                    if o[k] in (None, ""):
                        p.pop(k, None)
                    else:
                        p[k] = o[k]
        elif op == "stay":
            fields = {k: o[k] for k in ("q", "year", "season", "from", "to", "via", "note") if k in o}
            if "place" in o:
                fields["place"] = find_place(d, o["place"])["id"]
            if o.get("id"):
                s = next((x for x in d["stays"] if x["id"] == o["id"]), None)
                if s is None:
                    raise store.Bad(f"No stay {o['id']}.")
                if "q" in fields:  # a new precision: drop the old fields that no longer fit
                    for k in ("year", "season", "from", "to"):
                        s.pop(k, None)
                s.update(fields)
                for k in [k for k, v in s.items() if v in (None, "")]:
                    s.pop(k)
                log.append(f"~ stay {s['id']}")
            else:
                s = {"id": store.new_id("s"), **{k: v for k, v in fields.items() if v not in (None, "")}}
                d["stays"].append(s)
                log.append(f"+ stay {s['id']}")
        elif op == "flight":
            a, b = find_place(d, o.get("from"))["id"], find_place(d, o.get("to"))["id"]
            legs = [(a, b, o.get("year"), o.get("month"), o.get("date"))]
            if o.get("back"):
                bd = o.get("backDate")
                legs.append((b, a, int(bd[:4]) if bd else o.get("backYear", o.get("year")), o.get("backMonth", o.get("month")), bd))
            for fa, fb, y, m, dt in legs:
                f = {"id": store.new_id("f"), "from": fa, "to": fb, "year": y}
                if dt:
                    f["date"] = dt
                elif m:
                    f["month"] = m
                elif o.get("season"):
                    f["season"] = o["season"]
                if o.get("note"):
                    f["note"] = o["note"]
                d["flights"].append(f)
                log.append(f"+ flight {fa} → {fb} {y}{'-' + str(m) if m else ''} ({f['id']})")
        elif op == "delete":
            i = o.get("id")
            for key in ("stays", "flights"):
                n = len(d[key])
                d[key] = [x for x in d[key] if x["id"] != i]
                if len(d[key]) < n:
                    log.append(f"- {key[:-1]} {i}")
                    break
            else:
                p = find_place(d, i)
                used = [s for s in d["stays"] if s["place"] == p["id"]] + [f for f in d["flights"] if p["id"] in (f["from"], f["to"])]
                if used or d["home"] == p["id"]:
                    raise store.Bad(f"{p['name']} still has stays or flights (or is home): delete those first.")
                d["places"].remove(p)
                log.append(f"- place {p['name']}")
        elif op == "home":
            d["home"] = find_place(d, o.get("place"))["id"]
            log.append(f"~ home is {d['home']}")
        elif op == "flightYears":
            ys = set(d["flightYears"]) | set(o.get("add") or [])
            ys -= set(o.get("remove") or [])
            d["flightYears"] = sorted(ys)
            log.append(f"~ flights complete for: {d['flightYears']}")
        else:
            raise store.Bad(f"Unknown op {op!r}.")
    return log


def show(d):
    P = {p["id"]: p for p in d["places"]}
    home = P.get(d["home"], {}).get("name", "not set")
    print(f"Home: {home} · {len(d['places'])} places · {len(d['stays'])} stays · {len(d['flights'])} flights")
    print(f"Flights complete for: {', '.join(map(str, d['flightYears'])) or 'no year yet'}\n")
    by = {}
    for s in d["stays"]:
        for y in years_of(s):
            by.setdefault(y, [])
            if y == years_of(s)[0]:
                by[y].append(s)
    fl = {}
    for f in d["flights"]:
        fl.setdefault(f["year"], []).append(f)
    for y in sorted(set(by) | set(fl)):
        if not by.get(y) and not fl.get(y):
            continue
        print(f"── {y}")
        for s in sorted(by.get(y, []), key=sort_key):
            note = (f"  via: {s['via']}" if s.get("via") else "") + (f"  ({s['note']})" if s.get("note") else "")
            print(f"   {P[s['place']]['name']:<24} {when(s):<34} [{s['id']}]{note}")
        for f in sorted(fl.get(y, []), key=lambda f: (f.get("date") or "", f.get("month") or 0)):
            m = f.get("date") or (MON[f["month"] - 1] if f.get("month") else f.get("season", ""))
            print(f"   ✈ {P[f['from']]['name']} → {P[f['to']]['name']} {m} [{f['id']}]")


def main():
    if len(sys.argv) < 2 or sys.argv[1] in ("-h", "--help"):
        print(__doc__)
        return
    cmd = sys.argv[1]
    d = store.load()
    if cmd == "show":
        show(d)
    elif cmd == "json":
        print(json.dumps(d, ensure_ascii=False, indent=1))
    elif cmd == "places":
        for p in sorted(d["places"], key=lambda p: p["name"]):
            n = sum(1 for s in d["stays"] if s["place"] == p["id"])
            home = "  HOME" if p["id"] == d["home"] else ""
            print(f"{p['id']:<26} {p['name']:<24} {p.get('country', ''):<16} {p['lat']:>9.4f} {p['lon']:>10.4f} {p.get('color', ''):<8} {n} stays{home}")
    elif cmd == "find":
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "server"))
        import app  # noqa: E402
        try:
            for g in app.geocode(" ".join(sys.argv[2:])):
                print(f"{g['name']:<28} {g['country']:<16} {g['lat']:>9.4f} {g['lon']:>10.4f}  {g['kind']:<12} {g['label']}")
        except urllib.error.URLError as e:
            sys.exit(f"The place search could not be reached: {e}")
    elif cmd == "apply":
        src = sys.argv[2] if len(sys.argv) > 2 else "-"
        ops = json.loads(sys.stdin.read() if src == "-" else Path(src).read_text("utf-8"))
        if isinstance(ops, dict):
            ops = [ops]
        try:
            for _ in range(5):  # if the page saves at the same moment, start again from its version
                d = store.load()
                log = apply(d, json.loads(json.dumps(ops)))
                store.check(d)
                if "--dry-run" in sys.argv or store.save(d, base=d["saved"]) is not None:
                    break
            else:
                sys.exit("Nothing saved: the data kept changing. Try again.")
        except store.Bad as e:
            sys.exit(f"Nothing saved: {e}")
        print("\n".join(log))
        print("(dry run: nothing saved)" if "--dry-run" in sys.argv else "Saved.")
    else:
        sys.exit(f"Unknown command {cmd!r}. See --help.")


if __name__ == "__main__":
    main()
