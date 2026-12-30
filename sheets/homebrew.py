"""The DM's own compendium entries.

They are kept in data/homebrew.json, so the automatic backups cover them, and copied into the rules
database, so they can be used everywhere an SRD entry can: character sheets, encounters, the battle map.
Importing an SRD, or deleting the database, never loses them: they are put back at the next start.
"""
import json
import os
import re
import threading
import time

from srd import store

LOCK = threading.Lock()
SOURCE = {"source_id": store.HOMEBREW, "abbr": "HB"}
KINDS = ("spells", "monsters", "items", "feats", "backgrounds", "species", "rules") + store.EXTRA_CATS

LINE, LONG, YES, LIST, BLOCKS, MAP, SPELLS = "line", "long", "yes", "list", "blocks", "map", "spells"
COMMON = {"name": LINE, "description": LONG}
FIELDS = {
    "spells": {**COMMON, "level": LINE, "school": LINE, "casting_time": LINE, "range": LINE, "components": LINE, "duration": LINE,
               "concentration": YES, "ritual": YES, "higher_levels": LONG, "classes": LIST, "damage": LINE, "damage_types": LIST, "saves": LIST,
               "attack": LINE, "healing": YES, "area": MAP, "cantrip_damage": MAP},
    "monsters": {**COMMON, "size": LINE, "type": LINE, "subtype": LINE, "alignment": LINE, "cr": LINE, "ac": LINE, "hp": LINE, "hit_dice": LINE,
                 "speed": LINE, "abilities": MAP, "saves": MAP, "skills": MAP, "vulnerabilities": LINE, "resistances": LINE, "immunities": LINE,
                 "condition_immunities": LINE, "senses": LINE, "passive_perception": LINE, "languages": LINE, "gear": LINE, "environments": LINE,
                 "traits": BLOCKS, "actions": BLOCKS, "bonus_actions": BLOCKS, "reactions": BLOCKS, "legendary_actions": BLOCKS, "mythic_actions": BLOCKS},
    "items": {**COMMON, "type": LINE, "rarity": LINE, "attunement": LINE, "value": LINE, "weight": LINE, "category": LINE, "damage": LINE,
              "versatile_damage": LINE, "damage_type": LINE, "range": LINE, "properties": LIST, "mastery": LINE, "ranged": YES, "armor": LINE,
              "ac": LINE, "strength": LINE, "stealth_disadvantage": YES, "bonus": LINE, "ac_bonus": LINE},
    "feats": {**COMMON, "category": LINE, "prerequisite": LINE, "ability": LINE, "ability_choices": LIST, "ability_max": LINE, "repeatable": YES},
    "backgrounds": {**COMMON, "skills": LIST, "tools": LINE, "languages": LINE, "ability_scores": LINE, "feat": LINE, "feature_name": LINE,
                    "feature": LONG, "equipment": LONG},
    "species": {**COMMON, "size": LINE, "speed": LINE, "ability_bonuses": LINE, "traits": BLOCKS, "spells": SPELLS},
    "rules": {**COMMON, "category": LINE},
    **{c: {**COMMON, "subtitle": LINE, "fields": MAP} for c in store.EXTRA_CATS},
}


class Problem(ValueError):
    pass


def _line(v, limit=400):
    if isinstance(v, bool):
        return v
    if isinstance(v, (list, tuple)):
        v = ", ".join(str(x) for x in v)
    if isinstance(v, dict) or v is None:
        return ""
    return re.sub(r"\s+", " ", str(v)).strip()[:limit]


def clean(kind, entry):
    """Only the known fields, in the known shapes and within sensible lengths."""
    if kind not in FIELDS:
        raise Problem("That kind of entry cannot be added.")
    if not isinstance(entry, dict):
        raise Problem("The entry is empty.")
    out = {}
    for key, shape in FIELDS[kind].items():
        v = entry.get(key)
        if shape == LINE:
            v = _line(v)
        elif shape == LONG:
            v = str(v or "").replace("\r\n", "\n").strip()[:20000]
        elif shape == YES:
            v = bool(v)
        elif shape == LIST:
            v = [x for x in (_line(x, 80) for x in (v if isinstance(v, list) else str(v or "").split(","))[:60]) if x]
        elif shape == MAP:
            v = {_line(k, 80): _line(x, 400) for k, x in list(v.items())[:60] if _line(k, 80) and _line(x) != ""} if isinstance(v, dict) else {}
        elif shape == BLOCKS:
            v = [{"name": _line(b.get("name"), 160), "description": str(b.get("description") or "").replace("\r\n", "\n").strip()[:8000]}
                 for b in (v if isinstance(v, list) else [])[:60] if isinstance(b, dict)]
            v = [b for b in v if b["name"] or b["description"]]
        elif shape == SPELLS:
            v = [{"name": _line(s.get("name"), 120), "level": _line(s.get("level"), 4), "note": _line(s.get("note"), 200)}
                 for s in (v if isinstance(v, list) else [])[:40] if isinstance(s, dict) and _line(s.get("name"))]
        if v not in ("", [], {}, False):
            out[key] = v
    if not out.get("name"):
        raise Problem("Give the entry a name.")
    out["name"] = out["name"][:120]
    return out


class Homebrew:
    def __init__(self, data_dir, db_path):
        self.path = os.path.join(data_dir, "homebrew.json")
        self.db_path = db_path
        self.data = {"version": 1, "next": store.HOMEBREW_IDS, "entries": []}
        if os.path.exists(self.path):
            with open(self.path, encoding="utf-8") as fh:
                self.data = json.load(fh)
        self._index()

    def _index(self):
        self.by_id = {e["id"]: e for e in self.data["entries"]}
        self.hidden = {(e["kind"], e["id"]) for e in self.data["entries"] if e.get("hidden")}

    def _save(self):
        part = self.path + ".tmp"
        with open(part, "w", encoding="utf-8") as fh:
            json.dump(self.data, fh, ensure_ascii=False, indent=1)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(part, self.path)

    def _source(self, con):
        con.execute("INSERT OR IGNORE INTO sources (id, abbr, name) VALUES (?, ?, 'Homebrew')", (store.HOMEBREW, SOURCE["abbr"]))

    def _put(self, con, e):
        table = store.TABLE[e["kind"]][0]
        have = con.execute(f"SELECT 1 FROM {table} WHERE id = ?", (e["id"],)).fetchone()
        store.put(con, e["kind"], e["entry"], SOURCE, row_id=e["id"] if have else None, new_id=e["id"])

    def sync(self):
        """Makes the database hold exactly these entries (run at start)."""
        con = store.connect(self.db_path)
        try:
            con.execute("BEGIN IMMEDIATE")
            self._source(con)
            for kind in KINDS:
                table = store.TABLE[kind][0]
                cat = " AND cat = ?" if kind in store.EXTRA_CATS else ""
                for (row_id,) in con.execute(f"SELECT id FROM {table} WHERE source_id = ?{cat}", (store.HOMEBREW, *([kind] if cat else []))).fetchall():
                    if (self.by_id.get(row_id) or {}).get("kind") != kind:
                        store.delete(con, kind, row_id)
            for e in self.data["entries"]:
                self._put(con, e)
            store.link_spells(con, store.HOMEBREW)
            con.commit()
        except BaseException:
            con.rollback()
            raise
        finally:
            con.close()

    def _change(self, make):
        """Changes the list and the database together: if either fails, both stay as they were."""
        with LOCK:
            before = json.dumps(self.data)
            con = store.connect(self.db_path)
            try:
                con.execute("BEGIN IMMEDIATE")
                self._source(con)
                out = make(con)
                store.link_spells(con, store.HOMEBREW)
                self._save()
                con.commit()
                self._index()
                return out
            except BaseException:
                con.rollback()
                self.data = json.loads(before)
                self._index()
                raise
            finally:
                con.close()

    def save(self, kind, entry, hidden=False, entry_id=None):
        entry = clean(kind, entry)
        now = int(time.time() * 1000)

        def make(con):
            if entry_id is None:
                if len(self.data["entries"]) >= 5000:
                    raise Problem("The compendium holds 5000 entries of your own at most.")
                e = {"id": self.data["next"], "kind": kind, "created": now}
                self.data["next"] += 1
                self.data["entries"].append(e)
            else:
                e = next((x for x in self.data["entries"] if x["id"] == entry_id and x["kind"] == kind), None)
                if not e:
                    raise Problem("That entry is no longer there.")
            e.update(entry=entry, hidden=bool(hidden), updated=now)
            self._put(con, e)
            return e
        return self._change(make)

    def remove(self, entry_id):
        def make(con):
            e = next((x for x in self.data["entries"] if x["id"] == entry_id), None)
            if not e:
                raise Problem("That entry is no longer there.")
            self.data["entries"].remove(e)
            store.delete(con, e["kind"], entry_id)
            return e
        return self._change(make)
