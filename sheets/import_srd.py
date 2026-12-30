"""Puts an SRD into the compendium.

  python sheets/import_srd.py                      asks what to import
  python sheets/import_srd.py <folder, ZIP or file>  works out the format and imports it
  python sheets/import_srd.py --download 5e-bits-2024  downloads one of the free SRDs and imports it

The database is reference/dnd5e.sqlite. Importing again refreshes entries and keeps their ids, so
characters and encounters that use them are not affected. A copy of the database is kept first.
See docs/SRD-IMPORT.md.
"""
import argparse
import os
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from srd import fivebits_2014, fivebits_2024, open5e_2014, open5e_2024, oracle_json, store  # noqa: E402
from srd.common import Files  # noqa: E402

ENGINES = {"5e-bits-2014": fivebits_2014, "5e-bits-2024": fivebits_2024, "open5e-2014": open5e_2014, "open5e-2024": open5e_2024,
           "oracle": oracle_json}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_DB = os.environ.get("ORACLE_DND_DB") or os.path.join(ROOT, "reference", "dnd5e.sqlite")


class Stop(Exception):
    """Something the person can put right; shown without a traceback."""


def packs_in(path, only=None):
    """[(engine name, pack)] for everything importable at a path."""
    if not os.path.exists(path):
        raise Stop(f"There is nothing at {path}")
    files = Files(path)
    out = []
    for name, engine in ENGINES.items():
        if only and name != only:
            continue
        if engine is oracle_json:
            out += [(name, engine.convert(files, f)) for f in engine.all_packs(files)]
            continue
        folder = engine.find(files)
        if folder is not None:
            print(f"Found: {engine.NAME}")
            out.append((name, engine.convert(files, folder)))
    if not out:
        raise Stop("No SRD was recognised there. The formats are listed in docs/SRD-IMPORT.md.")
    editions = [p["srd"] for _, p in out if p.get("srd")]
    if len(editions) != len(set(editions)):
        raise Stop("That holds the same SRD in two formats. Choose one with --format.")
    return out


def download(name, folder):
    """Fetches the few data files a converter needs, straight from the project's own GitHub page."""
    engine = ENGINES[name]
    base, files = engine.DOWNLOAD
    print(f"Downloading {engine.NAME} from {base}")

    def one(f):
        for attempt in range(3):
            try:
                request = urllib.request.Request(base + f, headers={"User-Agent": "srd-import"})
                with urllib.request.urlopen(request, timeout=60) as r, open(os.path.join(folder, f), "wb") as out:
                    shutil.copyfileobj(r, out)
                return
            except OSError as exc:
                error = exc
                time.sleep(1 + attempt)
        raise Stop(f"Could not download {f}: {error}")

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(one, files))


def do_import(path, db_path, only=None):
    packs = packs_in(path, only)
    con = store.connect(db_path)
    try:
        theirs = con.execute("SELECT name FROM sources WHERE id IN (2, 4) AND name NOT LIKE 'SRD %'").fetchall()
        if theirs and any(p.get("srd") for _, p in packs):
            raise Stop(f"{db_path} already holds other rules data ({theirs[0][0]}). Move it away first, or choose another file with --db.")
        if con.execute("SELECT 1 FROM sources LIMIT 1").fetchone():
            copy = f"{db_path}.before-import"
            to = sqlite3.connect(copy)
            con.backup(to)
            to.close()
            print(f"The database as it was is kept in {os.path.basename(copy)}")
        for name, pack in packs:
            counts = store.load_pack(con, pack)
            print(f"Imported {pack.get('source', {}).get('name') or ENGINES[name].NAME}: " + ", ".join(f"{n} {kind}" for kind, n in counts.items()))
    finally:
        con.close()


def ask():
    print("Put an SRD into the compendium.\n")
    names = [n for n, e in ENGINES.items() if e.DOWNLOAD]
    for i, n in enumerate(names, 1):
        print(f"  {i}  Download and import {ENGINES[n].NAME}")
    print(f"  {len(names) + 1}  Import a folder, ZIP or JSON file I already have\n")
    print("Number 2 or 4 gives the 2024 rules, 1 or 3 the 2014 rules. You can import one of each.")
    pick = input("Choose a number (Enter to stop): ").strip()
    if not pick:
        return None, None
    if pick == str(len(names) + 1):
        return None, input("Drag the folder or file here and press Enter: ").strip().strip('"')
    if pick.isdigit() and 1 <= int(pick) <= len(names):
        return names[int(pick) - 1], None
    raise Stop("That is not one of the numbers.")


def main():
    ap = argparse.ArgumentParser(description="Puts an SRD into the compendium.")
    ap.add_argument("path", nargs="?", help="a folder, ZIP or JSON file")
    ap.add_argument("--download", choices=[n for n, e in ENGINES.items() if e.DOWNLOAD], help="download one of the free SRDs first")
    ap.add_argument("--format", choices=list(ENGINES), help="which converter to use, when a folder holds several formats")
    ap.add_argument("--db", default=DEFAULT_DB, help="the database to fill (default: reference/dnd5e.sqlite)")
    a = ap.parse_args()
    try:
        name, path = a.download, a.path
        if not name and not path:
            name, path = ask()
            if not name and not path:
                return 0
        if name:
            with tempfile.TemporaryDirectory(prefix="srd-") as folder:
                download(name, folder)
                do_import(folder, a.db, name)
        else:
            do_import(path, a.db, a.format)
        print("Done. Restart Oracle of Ruin if it is running.")
        return 0
    except (Stop, ValueError) as exc:
        print(f"Nothing was changed. {exc}")
    except sqlite3.OperationalError as exc:
        print(f"Nothing was changed. The database is in use or cannot be written: {exc}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
