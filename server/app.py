#!/usr/bin/env python3
"""
Travel Years (mytravels): the small server part. Python standard library only, nothing to install.

nginx serves the pages in public/ and passes /api to this program on 127.0.0.1:8791.
It signs Steff in, loads and saves travels.json (through server/store.py) and looks up
places by name on OpenStreetMap (Nominatim).

Everything it stores lives in data/ (outside the web folder, not in git):
  travels.json    places, stays, flights (shape: see store.py)
  auth.json       the password hash (scrypt)
  secret.key      signs the sign-in cookie (made on first start)
  setup-code.txt  one-time code for choosing the first password (deleted after use)
  backups/        the last 100 versions of travels.json
"""
import hashlib
import hmac
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))
import store  # noqa: E402

DATA = store.DATA
HOST, PORT = "127.0.0.1", int(os.environ.get("MTV_PORT", "8791"))
MAX_BODY = 5 * 1024 * 1024
SESSION_DAYS = 60
GEOCODE_URL = "https://nominatim.openstreetmap.org/search"
UA = "mytravels/1.0 (private travel map)"

tries = {"n": 0, "since": time.time()}
last_geocode = {"t": 0.0}


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def read_json(name, default):
    try:
        return json.loads((DATA / name).read_text("utf-8"))
    except (FileNotFoundError, ValueError):
        return default


def write_private(name, data: bytes):
    p = DATA / name
    tmp = p.with_name(p.name + f".tmp{secrets.token_hex(4)}")
    with open(tmp, "wb") as f:
        f.write(data)
    os.chmod(tmp, 0o600)
    os.replace(tmp, p)


def secret_key() -> bytes:
    p = DATA / "secret.key"
    if not p.exists():
        write_private("secret.key", secrets.token_bytes(32))
    return p.read_bytes()


def hash_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    h = hashlib.scrypt(pw.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024)
    return f"scrypt$32768$8$1${salt.hex()}${h.hex()}"


def check_password(pw: str, stored: str) -> bool:
    try:
        _, n, r, p, salt, h = stored.split("$")
        got = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=int(n), r=int(r), p=int(p), maxmem=64 * 1024 * 1024)
        return hmac.compare_digest(got.hex(), h)
    except (ValueError, TypeError):
        return False


def make_cookie() -> str:
    exp = str(int(time.time()) + SESSION_DAYS * 86400)
    sig = hmac.new(secret_key(), exp.encode(), hashlib.sha256).hexdigest()
    return f"{exp}.{sig}"


def cookie_ok(value: str) -> bool:
    try:
        exp, sig = value.split(".")
        good = hmac.new(secret_key(), exp.encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(sig, good) and int(exp) > time.time()
    except ValueError:
        return False


def too_many_tries() -> bool:
    if time.time() - tries["since"] > 900:
        tries.update(n=0, since=time.time())
    return tries["n"] >= 10


def note_try(good: bool):
    if good:
        tries.update(n=0, since=time.time())
    else:
        tries["n"] += 1


def geocode(q: str):
    """Up to 6 matches for a place name, from OpenStreetMap. Nominatim allows one question a second."""
    wait = 1.1 - (time.time() - last_geocode["t"])
    if wait > 0:
        time.sleep(wait)
    last_geocode["t"] = time.time()
    url = GEOCODE_URL + "?" + urllib.parse.urlencode(
        {"q": q, "format": "jsonv2", "limit": 6, "addressdetails": 1, "accept-language": "en"})
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=15) as r:  # noqa: S310 - fixed https address
        got = json.loads(r.read())
    out = []
    for g in got:
        a = g.get("address") or {}
        out.append({
            "name": g.get("name") or g.get("display_name", "").split(",")[0],
            "label": g.get("display_name", ""),
            "country": a.get("country", ""),
            "lat": round(float(g["lat"]), 5),
            "lon": round(float(g["lon"]), 5),
            "kind": g.get("addresstype") or g.get("type") or "",
        })
    return out


class Fail(Exception):
    def __init__(self, msg, status=400, **extra):
        super().__init__(msg)
        self.status, self.extra = status, extra


class Handler(BaseHTTPRequestHandler):
    server_version = "mtv"
    sys_version = ""

    def log_message(self, fmt, *args):  # one short line per request, without query strings
        sys.stderr.write(f"{self.command} {urlparse(self.path).path} {args[1] if len(args) > 1 else ''}\n")

    def send(self, status, body: bytes, ctype, extra_headers=()):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in extra_headers:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def json(self, obj, status=200, headers=()):
        self.send(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", headers)

    def body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise Fail("Too much data at once.", 413)
        try:
            d = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            raise Fail("The data could not be read.")
        if not isinstance(d, dict):
            raise Fail("The data could not be read.")
        return d

    def signed_in(self) -> bool:
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == "mtv" and cookie_ok(v):
                return True
        return False

    def require_login(self):
        if not self.signed_in():
            raise Fail("Please sign in.", 401, needsSetup=not read_json("auth.json", {}).get("hash"))

    def require_post(self):
        if self.command != "POST":
            raise Fail("Use POST.", 405)
        if self.headers.get("X-MTV") != "1":  # only our own page sends this header
            raise Fail("Missing header.", 403)

    def session_header(self, value, max_age):
        secure = "; Secure" if self.headers.get("X-Forwarded-Proto") == "https" else ""
        return ("Set-Cookie", f"mtv={value}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Strict{secure}")

    def do_GET(self):
        self.handle_api()

    def do_POST(self):
        self.handle_api()

    def handle_api(self):
        url = urlparse(self.path)
        if url.path != "/api":
            return self.json({"ok": False, "error": "Not found."}, 404)
        self.query = parse_qs(url.query)
        action = self.query.get("action", [""])[0]
        fn = getattr(self, f"act_{action}", None)
        try:
            if fn is None:
                raise Fail("Unknown action.", 404)
            fn()
        except Fail as e:
            self.json({"ok": False, "error": str(e), **e.extra}, e.status)
        except store.Bad as e:
            self.json({"ok": False, "error": str(e)}, 400)
        except Exception as e:  # noqa: BLE001 - one bad request must not stop the server
            sys.stderr.write(f"error in {action}: {e!r}\n")
            self.json({"ok": False, "error": "Something went wrong on the server."}, 500)

    # ---- sign in ----
    def act_login(self):
        self.require_post()
        if too_many_tries():
            raise Fail("Too many wrong tries. Wait 15 minutes.", 429)
        stored = read_json("auth.json", {}).get("hash", "")
        if not stored or not check_password(str(self.body().get("password", "")), stored):
            note_try(False)
            time.sleep(1)
            raise Fail("That password is not right.", 403)
        note_try(True)
        self.json({"ok": True}, headers=[self.session_header(make_cookie(), SESSION_DAYS * 86400)])

    def act_setup(self):
        """Choosing the first password, with the one-time code made when the site was installed."""
        self.require_post()
        if too_many_tries():
            raise Fail("Too many wrong tries. Wait 15 minutes.", 429)
        if read_json("auth.json", {}).get("hash"):
            raise Fail("A password is already set.", 403)
        code_file = DATA / "setup-code.txt"
        code = code_file.read_text().strip() if code_file.exists() else ""
        b = self.body()
        if not code or not hmac.compare_digest(code, str(b.get("code", "")).strip()):
            note_try(False)
            time.sleep(1)
            raise Fail("That setup code is not right.", 403)
        pw = str(b.get("password", ""))
        if len(pw) < 10:
            raise Fail("Choose a password of at least 10 characters.")
        write_private("auth.json", json.dumps({"hash": hash_password(pw), "set": now_iso()}).encode())
        code_file.unlink()
        note_try(True)
        self.json({"ok": True}, headers=[self.session_header(make_cookie(), SESSION_DAYS * 86400)])

    def act_logout(self):
        self.require_post()
        self.json({"ok": True}, headers=[self.session_header("", 0)])

    # ---- data ----
    def act_load(self):
        self.require_login()
        self.json({"ok": True, "data": store.load()})

    def act_save(self):
        """The whole data. 'base' is the version the page loaded; if it was saved elsewhere since
        (another device, or Claude), the save is refused and the page reloads and does it again."""
        self.require_login()
        self.require_post()
        b = self.body()
        d = b.get("data")
        if not isinstance(d, dict):
            raise Fail("No data in what was sent.")
        out = store.save(d, base=b.get("base"))
        if out is None:
            raise Fail("Your travels were changed elsewhere since this page loaded them.", 409)
        self.json({"ok": True, "data": out})

    def act_find(self):
        self.require_login()
        q = self.query.get("q", [""])[0].strip()
        if not 2 <= len(q) <= 120:
            raise Fail("Type a place name.")
        try:
            self.json({"ok": True, "results": geocode(q)})
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError):
            raise Fail("The place search could not be reached. Click the map instead.", 502)

    def act_backup(self):
        self.require_login()
        name = f"mytravels-backup-{datetime.now():%Y-%m-%d}.json"
        self.send(200, json.dumps(store.load(), ensure_ascii=False, indent=1).encode(), "application/json; charset=utf-8",
                  [("Content-Disposition", f'attachment; filename="{name}"')])


def main():
    DATA.mkdir(mode=0o750, exist_ok=True)
    secret_key()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    sys.stderr.write(f"Travel Years listening on {HOST}:{PORT}, data in {DATA}\n")
    srv.serve_forever()


if __name__ == "__main__":
    main()
