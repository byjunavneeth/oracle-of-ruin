import hashlib
import hmac
import json
import os
import re
import sqlite3
import sys
import threading
from functools import wraps
from urllib.parse import unquote

import autocalc
import effects
import level_up
import rulestext as rt
from homebrew import Homebrew, Problem
from srd import store
from flask import Flask, abort, g, redirect, render_template, request, url_for
from werkzeug.middleware.proxy_fix import ProxyFix

APP_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(APP_DIR)
DATA_DIR = os.environ.get("ORACLE_DATA_DIR", os.path.join(ROOT_DIR, "data"))
os.makedirs(DATA_DIR, exist_ok=True)
# Rules database (spells, items, monsters, feats...). It starts empty: sheets/import_srd.py fills it from
# a free SRD, and the DM can add entries in the Compendium.
DND_DB = os.environ.get("ORACLE_DND_DB") or os.path.join(ROOT_DIR, "reference", "dnd5e.sqlite")
CHAR_DB = os.path.join(DATA_DIR, "characters.sqlite")
CUSTOM_BACKGROUND_DB = os.path.join(DATA_DIR, "custom_backgrounds.sqlite")
# Homebrew classes, subclasses and species made in the character editor.
CUSTOM_CONTENT_DB = os.path.join(DATA_DIR, "custom_content.sqlite")

app = Flask(__name__)
# The Oracle of Ruin Node server proxies this app under /cs and sets X-Forwarded-Prefix.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_prefix=1)
app.json.sort_keys = False
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024  # the same as SHEETS_LIMIT in server/server.js

ABILITIES = [
    ("strength", "Strength"),
    ("dexterity", "Dexterity"),
    ("constitution", "Constitution"),
    ("intelligence", "Intelligence"),
    ("wisdom", "Wisdom"),
    ("charisma", "Charisma"),
]

SKILLS = [
    ("Acrobatics", "Dexterity"),
    ("Animal Handling", "Wisdom"),
    ("Arcana", "Intelligence"),
    ("Athletics", "Strength"),
    ("Deception", "Charisma"),
    ("History", "Intelligence"),
    ("Insight", "Wisdom"),
    ("Intimidation", "Charisma"),
    ("Investigation", "Intelligence"),
    ("Medicine", "Wisdom"),
    ("Nature", "Intelligence"),
    ("Perception", "Wisdom"),
    ("Performance", "Charisma"),
    ("Persuasion", "Charisma"),
    ("Religion", "Intelligence"),
    ("Sleight of Hand", "Dexterity"),
    ("Stealth", "Dexterity"),
    ("Survival", "Wisdom"),
]

SAVE_PROFS = {
    "Barbarian": ["Strength", "Constitution"],
    "Bard": ["Dexterity", "Charisma"],
    "Cleric": ["Wisdom", "Charisma"],
    "Druid": ["Intelligence", "Wisdom"],
    "Fighter": ["Strength", "Constitution"],
    "Monk": ["Strength", "Dexterity"],
    "Paladin": ["Wisdom", "Charisma"],
    "Ranger": ["Strength", "Dexterity"],
    "Rogue": ["Dexterity", "Intelligence"],
    "Sorcerer": ["Constitution", "Charisma"],
    "Warlock": ["Wisdom", "Charisma"],
    "Wizard": ["Intelligence", "Wisdom"],
    "Artificer": ["Constitution", "Intelligence"],
}

# 2024 multiclassing: a score of 13 or more in the main ability of the class you have and of the one you
# take up. Each inner list is "any one of these"; every inner list must be met.
PRIMARY_ABILITIES = {
    "Barbarian": [["Strength"]], "Bard": [["Charisma"]], "Cleric": [["Wisdom"]], "Druid": [["Wisdom"]],
    "Fighter": [["Strength", "Dexterity"]], "Monk": [["Dexterity"], ["Wisdom"]],
    "Paladin": [["Strength"], ["Charisma"]], "Ranger": [["Dexterity"], ["Wisdom"]], "Rogue": [["Dexterity"]],
    "Sorcerer": [["Charisma"]], "Warlock": [["Charisma"]], "Wizard": [["Intelligence"]], "Artificer": [["Intelligence"]],
}

# 2024 multiclassing: what a class gives when it is not your first class.
MULTICLASS_PROFS = {
    "Barbarian": "Shields, Martial weapons",
    "Bard": "Light armor, one skill of your choice, one Musical Instrument of your choice",
    "Cleric": "Light and Medium armor, Shields",
    "Druid": "Light armor, Shields",
    "Fighter": "Light and Medium armor, Shields, Martial weapons",
    "Monk": "None",
    "Paladin": "Light and Medium armor, Shields, Martial weapons",
    "Ranger": "Light and Medium armor, Shields, Martial weapons, one skill from the Ranger's skill list",
    "Rogue": "Light armor, one skill from the Rogue's skill list, Thieves' Tools",
    "Sorcerer": "None",
    "Warlock": "Light armor",
    "Wizard": "None",
    "Artificer": "Light and Medium armor, Shields, Thieves' Tools, Tinker's Tools",
}

HIT_DIE_FACES = {
    "Barbarian": 12,
    "Fighter": 10,
    "Paladin": 10,
    "Ranger": 10,
    "Bard": 8,
    "Cleric": 8,
    "Druid": 8,
    "Monk": 8,
    "Rogue": 8,
    "Warlock": 8,
    "Artificer": 8,
    "Sorcerer": 6,
    "Wizard": 6,
}

BACKGROUNDS = [
    "Acolyte", "Artisan", "Charlatan", "Criminal", "Entertainer", "Folk Hero",
    "Guild Artisan", "Hermit", "Noble", "Sage", "Sailor", "Soldier", "Urchin",
]

ALIGNMENTS = [
    "Lawful Good", "Neutral Good", "Chaotic Good",
    "Lawful Neutral", "True Neutral", "Chaotic Neutral",
    "Lawful Evil", "Neutral Evil", "Chaotic Evil", "Unaligned",
]

ABILITY_MOD = {"str": "strength", "dex": "dexterity", "con": "constitution",
               "int": "intelligence", "wis": "wisdom", "cha": "charisma"}

BACKGROUND_SKILLS = {
    "Acolyte": ["Insight", "Religion"], "Artisan": ["Insight", "Persuasion"],
    "Charlatan": ["Deception", "Sleight of Hand"], "Criminal": ["Deception", "Stealth"],
    "Entertainer": ["Acrobatics", "Performance"], "Folk Hero": ["Animal Handling", "Survival"],
    "Guild Artisan": ["Insight", "Persuasion"], "Hermit": ["Medicine", "Religion"],
    "Noble": ["History", "Persuasion"], "Sage": ["Arcana", "History"],
    "Sailor": ["Athletics", "Perception"], "Soldier": ["Athletics", "Intimidation"],
    "Urchin": ["Sleight of Hand", "Stealth"],
}


def parse_ability_bonuses(text):
    """Parse '+2 Dex, +1 Wis, +2 to 1 of Str/...' into fixed dict + notes list."""
    fixed, notes = {}, []
    if not text:
        return fixed, notes
    for part in text.split(","):
        part = part.strip()
        m = re.match(r"^([+\u2212-])\s*(\d+)\s+(Str|Dex|Con|Int|Wis|Cha)$", part)
        if m:
            sign = -1 if m.group(1) in ("\u2212", "-") else 1
            key = ABILITY_MOD[m.group(3).lower()]
            fixed[key] = sign * int(m.group(2))
        elif part:
            notes.append(part)
    return fixed, notes


def get_dnd():
    if "dnd" not in g:
        g.dnd = sqlite3.connect(DND_DB)
        g.dnd.row_factory = sqlite3.Row
    return g.dnd


READY = set()  # the databases whose tables were looked after since the start
READY_LOCK = threading.Lock()


def connect(path, prepare):
    """Opens a database. Its tables are made or brought up to date the first time only."""
    new = path not in READY or not os.path.exists(path)
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    if new:
        with READY_LOCK:
            prepare(con)
            con.commit()
            READY.add(path)
    return con


def prepare_backgrounds(con):
    con.execute("""CREATE TABLE IF NOT EXISTS custom_backgrounds (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_user_id INTEGER,
        name TEXT NOT NULL DEFAULT '',
        skills TEXT DEFAULT '', tools TEXT DEFAULT '', languages TEXT DEFAULT '',
        equipment TEXT DEFAULT '', feat TEXT DEFAULT '', description TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now'))
    )""")


def get_custom_backgrounds():
    if "custom_backgrounds" not in g:
        g.custom_backgrounds = connect(CUSTOM_BACKGROUND_DB, prepare_backgrounds)
    return g.custom_backgrounds


def get_chars():
    if "chars" not in g:
        backgrounds = get_custom_backgrounds()  # first: old characters may bring theirs along
        g.chars = connect(CHAR_DB, lambda con: prepare_characters(con, backgrounds))
    return g.chars


def prepare_characters(con, custom_db):
    con.execute("""CREATE TABLE IF NOT EXISTS characters (
        id INTEGER PRIMARY KEY,
        created_at TEXT DEFAULT (datetime('now')),
        owner_user_id INTEGER REFERENCES users(id),
        name TEXT NOT NULL,
        player_name TEXT DEFAULT '',
        class_name TEXT NOT NULL,
        subclass_name TEXT DEFAULT '',
        level INTEGER NOT NULL DEFAULT 1,
        species_name TEXT DEFAULT '',
        background TEXT DEFAULT '',
        background_custom TEXT DEFAULT '',
        background_custom_name TEXT DEFAULT '',
        custom_background_id INTEGER,
        alignment TEXT DEFAULT '',
        xp INTEGER DEFAULT 0,
        armor_class INTEGER,
        hp_max INTEGER,
        hp_current INTEGER,
        hp_temp INTEGER DEFAULT 0,
        heroic_inspiration INTEGER DEFAULT 0,
        strength INTEGER DEFAULT 10,
        dexterity INTEGER DEFAULT 10,
        constitution INTEGER DEFAULT 10,
        intelligence INTEGER DEFAULT 10,
        wisdom INTEGER DEFAULT 10,
        charisma INTEGER DEFAULT 10,
        save_profs TEXT DEFAULT '[]',
        skill_profs TEXT DEFAULT '[]',
        attacks TEXT DEFAULT '',
        equipment TEXT DEFAULT '',
        cp INTEGER DEFAULT 0, sp INTEGER DEFAULT 0, ep INTEGER DEFAULT 0,
        gp INTEGER DEFAULT 0, pp INTEGER DEFAULT 0,
        personality_traits TEXT DEFAULT '', ideals TEXT DEFAULT '',
        bonds TEXT DEFAULT '', flaws TEXT DEFAULT '',
        backstory TEXT DEFAULT '', appearance TEXT DEFAULT '',
        allies TEXT DEFAULT '', notes TEXT DEFAULT ''
    )""")
    con.execute("""CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('dm', 'user')),
        created_at TEXT DEFAULT (datetime('now'))
    )""")
    cols = {r[1] for r in con.execute("PRAGMA table_info(characters)")}
    user_cols = {r[1] for r in con.execute("PRAGMA table_info(users)")} if con.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='users'"
    ).fetchone() else set()
    app.config["OLD_USERS"] = "password_hash" in user_cols  # from before the table server
    if "owner_user_id" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN owner_user_id INTEGER")
    if "spells_selected" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN spells_selected TEXT DEFAULT '[]'")
    if "items_selected" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN items_selected TEXT DEFAULT '[]'")
    if "items_attuned" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN items_attuned TEXT DEFAULT '[]'")
    if "items_worn" not in cols:
        # Worn armor, Shield and the like: {item id: extra bonus}. Empty until the first choice is made
        # (then the first armor and Shield carried count as worn). An empty armor_class means automatic.
        con.execute("ALTER TABLE characters ADD COLUMN items_worn TEXT")
    if "skill_expertise" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN skill_expertise TEXT DEFAULT '[]'")
    if "spell_slots_used" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN spell_slots_used TEXT DEFAULT '{}'")
    if "heroic_inspiration" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN heroic_inspiration INTEGER DEFAULT 0")
    if "background_custom" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN background_custom TEXT DEFAULT ''")
    if "background_custom_name" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN background_custom_name TEXT DEFAULT ''")
    if "custom_background_id" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN custom_background_id INTEGER")
    if "campaign_id" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN campaign_id TEXT DEFAULT ''")
    if "feats" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN feats TEXT DEFAULT '[]'")
    if "custom_items" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN custom_items TEXT DEFAULT '[]'")
    if "hit_dice_used" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN hit_dice_used INTEGER DEFAULT 0")
    if "exhaustion" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN exhaustion INTEGER DEFAULT 0")
    if "rest_state" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN rest_state TEXT DEFAULT '{}'")
    if "multiclass" not in cols:
        # Further classes: [{"class", "subclass", "level"}]; "level" stays the total character level.
        con.execute("ALTER TABLE characters ADD COLUMN multiclass TEXT DEFAULT '[]'")
    if "hit_dice_spent" not in cols:
        # Hit Point Dice spent, by die size ({"10": 1, "6": 2}); hit_dice_used keeps the total.
        con.execute("ALTER TABLE characters ADD COLUMN hit_dice_spent TEXT DEFAULT '{}'")
    if "overrides" not in cols:
        con.execute("ALTER TABLE characters ADD COLUMN overrides TEXT DEFAULT '{}'")
    for col in ("death_success", "death_fail"):
        if col not in cols:
            con.execute(f"ALTER TABLE characters ADD COLUMN {col} INTEGER DEFAULT 0")
    # Back above 0 Hit Points by any route (sheet, battle board, rest, editor): the marks are wiped.
    con.execute("""CREATE TRIGGER IF NOT EXISTS death_saves_reset AFTER UPDATE OF hp_current ON characters
                   WHEN (NEW.hp_current IS NULL OR NEW.hp_current > 0) AND (NEW.death_success OR NEW.death_fail)
                   BEGIN UPDATE characters SET death_success = 0, death_fail = 0 WHERE id = NEW.id; END""")
    # A deleted character's number is never given to a new one (other saved things refer to it).
    con.execute("CREATE TABLE IF NOT EXISTS used_ids (name TEXT PRIMARY KEY, last INTEGER NOT NULL)")
    con.execute("""CREATE TRIGGER IF NOT EXISTS remember_character_id AFTER DELETE ON characters
                   BEGIN INSERT OR REPLACE INTO used_ids (name, last) VALUES ('characters',
                   MAX(OLD.id, COALESCE((SELECT last FROM used_ids WHERE name = 'characters'), 0))); END""")
    if "auto_text" not in cols:
        # Rules text and item or spell details changed by hand: {key: {"values": {field: text}, "hidden": true}}.
        con.execute("ALTER TABLE characters ADD COLUMN auto_text TEXT DEFAULT '{}'")
    if "ruleset" not in cols:
        # Characters made before the choice existed keep the 2014 rules they were built with.
        con.execute("ALTER TABLE characters ADD COLUMN ruleset TEXT DEFAULT '2014'")
    con.commit()
    legacy_table = con.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='custom_backgrounds'"
    ).fetchone()
    if legacy_table:
        for legacy in con.execute(
            """SELECT id, character_id, owner_user_id, name, skills, tools, languages,
                      equipment, feat, description
               FROM custom_backgrounds"""
        ).fetchall():
            custom_db.execute(
                """INSERT OR IGNORE INTO custom_backgrounds
                   (id, owner_user_id, name, skills, tools, languages, equipment, feat, description)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (legacy["id"], legacy["owner_user_id"], legacy["name"], legacy["skills"],
                 legacy["tools"], legacy["languages"], legacy["equipment"], legacy["feat"],
                 legacy["description"]),
            )
            con.execute(
                "UPDATE characters SET custom_background_id = ? WHERE id = ?",
                (legacy["id"], legacy["character_id"])
            )
    for legacy in con.execute(
        """SELECT id, owner_user_id, background_custom_name, background_custom
           FROM characters
           WHERE background = '__custom__' AND custom_background_id IS NULL
             AND background_custom != ''"""
    ).fetchall():
        try:
            values = json.loads(legacy["background_custom"])
        except (TypeError, ValueError):
            values = {"description": legacy["background_custom"]}
        cur = custom_db.execute(
            """INSERT INTO custom_backgrounds
               (owner_user_id, name, skills, tools, languages, equipment, feat, description)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (legacy["owner_user_id"], legacy["background_custom_name"],
             values.get("skills", ""), values.get("tools", ""), values.get("languages", ""),
             values.get("equipment", ""), values.get("feat", ""), values.get("description", "")),
        )
        con.execute(
            "UPDATE characters SET custom_background_id = ? WHERE id = ?",
            (cur.lastrowid, legacy["id"])
        )
    custom_db.commit()
    con.commit()


def current_user():
    """Identity is supplied by the Oracle of Ruin server through trusted proxy headers.

    This Flask app only listens on 127.0.0.1, so only the Node proxy can reach it.
    """
    if "oracle_user" in g:
        return g.oracle_user
    username = unquote(request.headers.get("X-Oracle-User") or "").strip()
    role = "dm" if request.headers.get("X-Oracle-Role") == "dm" else "user"
    if not username:
        g.oracle_user = None
        return None
    db = get_chars()
    row = db.execute(
        "SELECT id, username, role FROM users WHERE username = ?", (username,)
    ).fetchone()
    if not row:
        if app.config.get("OLD_USERS"):
            db.execute("INSERT INTO users (username, password_hash, role) VALUES (?, '', 'user')", (username,))
        else:
            db.execute("INSERT INTO users (username, role) VALUES (?, 'user')", (username,))
        db.commit()
        row = db.execute(
            "SELECT id, username, role FROM users WHERE username = ?", (username,)
        ).fetchone()
    g.oracle_user = {"id": row["id"], "username": row["username"], "role": role}
    return g.oracle_user


def current_campaign():
    return (request.headers.get("X-Oracle-Campaign") or "").strip()


def is_dm():
    user = current_user()
    return bool(user and user["role"] == "dm")


SHEETS_KEY = os.environ.get("ORACLE_SHEETS_KEY")


@app.before_request
def only_the_table():
    """Everything comes through the table server, which knows who is asking. Without this, any page or
    program on this computer could write its own X-Oracle-Role: dm."""
    if SHEETS_KEY and not hmac.compare_digest(request.headers.get("X-Oracle-Key") or "", SHEETS_KEY):
        abort(403)


def login_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if current_user() is None:
            abort(401)
        return fn(*args, **kwargs)
    return wrapper


def dm_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not is_dm():
            abort(403)
        return fn(*args, **kwargs)
    return wrapper


def can_access_character(row):
    user = current_user()
    if user is None or row is None:
        return False
    campaign = current_campaign()
    if campaign and (row["campaign_id"] or "") not in ("", campaign):
        return False
    return user["role"] == "dm" or row["owner_user_id"] == user["id"]


def load_character_or_403(char_id):
    c = get_chars().execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
    if not c:
        abort(404)
    if not can_access_character(c):
        abort(403)
    return c


# Most changes read the sheet, alter a list and write it back, so they are made one at a time: two
# arriving together would otherwise undo each other.
WRITE_LOCK = threading.Lock()


@app.before_request
def one_change_at_a_time():
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return
    request.get_data(parse_form_data=True)  # read it all first: a slow upload must not hold the others up
    WRITE_LOCK.acquire()
    g.holds_write_lock = True


def json_body():
    """The JSON object a request sent, or {} for anything else."""
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


@app.errorhandler(OverflowError)
def too_large(exc):
    return {"error": "That number is too large."}, 400


@app.teardown_appcontext
def close_dbs(exc):
    try:
        for key in ("dnd", "chars", "custom_backgrounds", "custom_content"):
            con = g.pop(key, None)
            if con is not None:
                con.close()
    finally:
        if g.pop("holds_write_lock", False):
            WRITE_LOCK.release()


# ---- 2014 or 2024 rules, chosen per character ----
# Source 2 is the 2014 SRD (5.1), source 4 the 2024 one (5.2.1). Where a name is in both, the character's
# ruleset decides which copy is used. Options that only one of the two has are offered only for that
# ruleset; options from anywhere else are offered for both. The DM's own entry wins over one of the same name.
PHB_2014, PHB_2024 = 2, 4
HB = Homebrew(DATA_DIR, DND_DB)  # the DM's own compendium entries


def may_see(cat, item_id):
    """The DM can keep an entry of their own hidden from the players."""
    return (cat, item_id) not in HB.hidden or is_dm()


def seen_only(col="id"):
    """SQL that leaves the DM's hidden entries out of what a player is shown."""
    ids = "" if is_dm() else ",".join(str(i) for _, i in HB.hidden)
    return f"{col} NOT IN ({ids})" if ids else "1"


def norm_rules(value):
    """2024 unless 2014 is asked for: the 2024 rules are the default everywhere."""
    return "2014" if str(value or "").strip() == "2014" else "2024"


def req_rules():
    """The ruleset a lookup asks for (?rules=2014|2024); 2024 when not given."""
    return norm_rules(request.args.get("rules"))


def src_order(col="source_id", rules="2024"):
    first, second = (PHB_2024, PHB_2014) if norm_rules(rules) == "2024" else (PHB_2014, PHB_2024)
    return f"CASE {col} WHEN {store.HOMEBREW} THEN -1 WHEN {first} THEN 0 WHEN {second} THEN 1 ELSE 2 END"


def edition_of(source_ids):
    """'2014', '2024' or 'both': which ruleset offers an option, from the sources that print it."""
    ids = set(source_ids)
    if ids == {PHB_2024}:
        return "2024"
    if ids == {PHB_2014}:
        return "2014"
    return "both"


def _canonical(table, where=""):
    rows = get_dnd().execute(
        f"SELECT name, group_concat(DISTINCT source_id) AS srcs FROM {table} {where} GROUP BY name COLLATE NOCASE"
    ).fetchall()
    out = []
    for r in rows:
        ids = [int(x) for x in str(r["srcs"] or "").split(",") if x.strip().isdigit()]
        out.append({"name": r["name"], "rules": edition_of(ids)})
    return sorted(out, key=lambda r: r["name"].lower())


def canonical_classes():
    """One row per class name (the classes have the same names in both rulesets)."""
    rows = get_dnd().execute(
        f"""SELECT id, name, hit_die, spellcasting_ability, caster_progression, source_id
           FROM classes ORDER BY name, {src_order()}"""
    ).fetchall()
    seen, out = set(), []
    for r in rows:
        if r["name"] not in seen:
            seen.add(r["name"])
            out.append(r)
    return sorted(out, key=lambda r: r["name"])


def _col(row, name):
    return row[name] if row is not None and name in row.keys() else None


def class_facts(cls):
    """Hit die, saves, main abilities and multiclass proficiencies for a rules class: the built-in
    tables for the classic classes (or the class a renamed one copies), else what the reference data stores."""
    name = cls["name"]
    base = _col(cls, "reskin_of")
    look = name if name in HIT_DIE_FACES else (base or name)
    def stored(col):
        try:
            return json.loads(_col(cls, col) or "[]")
        except ValueError:
            return []
    die = HIT_DIE_FACES.get(look)
    if not die:
        m = re.search(r"d(\d+)", str(_col(cls, "hit_die") or ""))
        die = int(m.group(1)) if m else 8
    return {
        "hit_die": die,
        "saves": SAVE_PROFS.get(look) or stored("saves"),
        "primary": PRIMARY_ABILITIES.get(look) or stored("primary_ability"),
        "mc_profs": MULTICLASS_PROFS.get(look) or (_col(cls, "mc_profs") or ""),
        "spell_list": base or name,
    }


def class_names(name):
    """A class's name and, for a renamed copy (Priest of the Cleric), the class it copies: its
    subclasses are offered too."""
    r = get_dnd().execute("SELECT * FROM classes WHERE name = ? COLLATE NOCASE", (name,)).fetchall()
    out = [name]
    for row in r:
        b = _col(row, "reskin_of")
        if b and b.lower() not in (x.lower() for x in out):
            out.append(b)
    return out


def class_row(name, rules="2024"):
    return get_dnd().execute(
        f"""SELECT * FROM classes WHERE name = ? COLLATE NOCASE
           ORDER BY {src_order('source_id', rules)} LIMIT 1""",
        (name,),
    ).fetchone()


def canonical_species():
    return _canonical("species", f"WHERE parent_id IS NULL AND {seen_only()}")


def canonical_backgrounds():
    return _canonical("backgrounds", f"WHERE {seen_only()}")


def background_row(name, rules="2024"):
    return get_dnd().execute(
        f"""SELECT * FROM backgrounds WHERE name = ? COLLATE NOCASE
           ORDER BY {seen_only()} DESC, {src_order('source_id', rules)} LIMIT 1""",
        (name,),
    ).fetchone()


def subclass_row(class_name, sub_name, rules="2024"):
    """The copy of a subclass whose features the sheet uses: one that has features,
    from the character's ruleset first."""
    if not sub_name:
        return None
    names = class_names(class_name)
    return get_dnd().execute(
        f"""SELECT s.* FROM subclasses s JOIN classes c ON c.id = s.class_id
           WHERE c.name COLLATE NOCASE IN ({",".join("?" for _ in names)}) AND s.name = ? COLLATE NOCASE
           ORDER BY EXISTS (SELECT 1 FROM class_features f WHERE f.subclass_id = s.id) DESC,
                    {src_order('s.source_id', rules)}, {src_order('c.source_id', rules)}
           LIMIT 1""",
        (*names, sub_name),
    ).fetchone()


def species_speed_text(sp):
    """'30 ft.' for a species row; the 2024 rows keep the number only in their raw data."""
    if not sp:
        return None
    if sp["speed_text"]:
        return sp["speed_text"]
    try:
        speed = json.loads(sp["raw_json"] or "{}").get("speed")
    except (TypeError, ValueError):
        speed = None
    if isinstance(speed, dict):
        speed = speed.get("walk")
    return f"{speed} ft." if isinstance(speed, int) else None


# ---- Homebrew classes, subclasses and species (made in the character editor) ----
CUSTOM_KINDS = ("class", "subclass", "species")
CUSTOM_PROGRESSION = {"full": "full", "half": "artificer", "third": "1/3", "pact": "pact"}


def get_custom_content():
    if "custom_content" not in g:
        con = sqlite3.connect(CUSTOM_CONTENT_DB)
        con.row_factory = sqlite3.Row
        con.execute("""CREATE TABLE IF NOT EXISTS custom_content (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            kind TEXT NOT NULL,
            owner_user_id INTEGER,
            name TEXT NOT NULL,
            parent TEXT DEFAULT '',
            data TEXT DEFAULT '{}',
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now'))
        )""")
        con.commit()
        g.custom_content = con
    return g.custom_content


def dm_user_ids():
    return {r["id"] for r in get_chars().execute("SELECT id FROM users WHERE role = 'dm'")}


def custom_list(owner_id=None, for_request=False):
    """Homebrew a person can use: their own, anything the DM made, and unowned entries.
    The DM can use everything. for_request: the signed-in person; otherwise owner_id
    (the owner of the character being shown)."""
    cache = g.setdefault("custom_cache", {})
    key = ("req",) if for_request else ("owner", owner_id)
    if key in cache:
        return cache[key]
    rows = []
    for r in get_custom_content().execute("SELECT * FROM custom_content ORDER BY name COLLATE NOCASE, id"):
        d = dict(r)
        try:
            d["data"] = json.loads(d["data"] or "{}")
        except (TypeError, ValueError):
            d["data"] = {}
        rows.append(d)
    dms = dm_user_ids()
    if for_request:
        user = current_user()
        who, is_dm_user = (user["id"], user["role"] == "dm") if user else (None, False)
    else:
        who, is_dm_user = owner_id, owner_id in dms
    out = rows if is_dm_user else [r for r in rows if r["owner_user_id"] in (None, who) or r["owner_user_id"] in dms]
    cache[key] = out
    return out


def find_custom(kind, name, owner_id=None, for_request=False, parent=None):
    if not name:
        return None
    want = str(name).strip().casefold()
    hits = [r for r in custom_list(owner_id, for_request)
            if r["kind"] == kind and r["name"].casefold() == want
            and (parent is None or (r["parent"] or "").casefold() == str(parent).casefold())]
    if not hits:
        return None
    mine = owner_id if not for_request else (current_user() or {"id": None})["id"]
    return next((r for r in hits if r["owner_user_id"] == mine), hits[0])


def class_info(name, rules="2024", owner_id=None, for_request=False):
    """A class as the sheet needs it, from the rules data or the person's homebrew."""
    if not name:
        return None
    cls = class_row(name, rules)
    if cls:
        facts = class_facts(cls)
        return {
            "name": cls["name"], "custom": False, "id": cls["id"],
            "hit_die": facts["hit_die"],
            "spell_key": ABILITY_MOD.get(cls["spellcasting_ability"]) if cls["spellcasting_ability"] else None,
            "prog": cls["caster_progression"] if cls["spellcasting_ability"] else None,
            "saves": facts["saves"],
            "primary": facts["primary"],
            "spell_list": facts["spell_list"],
            "mc_profs": facts["mc_profs"],
            "description": "", "features": [], "raw": json.loads(_col(cls, "raw_json") or "{}"),
        }
    cu = find_custom("class", name, owner_id, for_request)
    if not cu:
        return None
    d = cu["data"]
    spell_key = ABILITY_MOD.get(d.get("spell_ability") or "")
    prog = CUSTOM_PROGRESSION.get(d.get("progression") or "") if spell_key else None
    return {
        "name": cu["name"], "custom": True, "custom_id": cu["id"], "id": None,
        "hit_die": int(d.get("hit_die") or 8),
        "spell_key": spell_key if prog else None, "prog": prog,
        "saves": list(d.get("saves") or []),
        "primary": [[a] for a in (d.get("primary") or [])],
        "spell_list": d.get("spell_list") or "",
        "mc_profs": d.get("mc_profs") or "",
        "description": d.get("description") or "",
        "features": list(d.get("features") or []),
    }


def class_casting(info, subclass, level, rules, mods):
    """How a class casts at a class level, or None: its ability, slots table, spell list and spell counts.
    Eldritch Knights and Arcane Tricksters cast through their subclass, from the Wizard list."""
    if not info:
        return None
    third = None
    key, prog, spell_list = info["spell_key"], info["prog"], info["spell_list"]
    if not key and not info["custom"] and autocalc.third_caster(info["name"], subclass, level):
        third = (info["name"].lower(), subclass.lower())
        key, prog, spell_list = "intelligence", "1/3", "Wizard"
    if not key:
        return None
    top = max_spell_level(prog, level)
    return {"key": key, "prog": prog, "spell_list": spell_list, "max_level": top,
            "limits": autocalc.spell_limits(info.get("raw"), level, mods, top, third, rules)}


def class_block(info, class_level, sub_name, rules="2024", owner_id=None, for_request=False):
    """A class's features up to its level, and its subclass's (rules data or homebrew)."""
    feats, subfeats, sub_desc = [], [], None
    if info["custom"]:
        feats = [{"name": f["name"], "level": f["level"], "description": f.get("description", ""), "subclass_id": None}
                 for f in info["features"] if f.get("level", 1) <= class_level]
    else:
        feats = [dict(r) for r in get_dnd().execute(
            """SELECT name, level, description, subclass_id FROM class_features
               WHERE class_id = ? AND subclass_id IS NULL AND level <= ? ORDER BY level, name""",
            (info["id"], class_level),
        )]
    if sub_name:
        srow = None if info["custom"] else subclass_row(info["name"], sub_name, rules)
        if srow:
            subfeats = [dict(r) for r in get_dnd().execute(
                "SELECT name, level, description, subclass_id FROM class_features WHERE subclass_id = ? AND level <= ? ORDER BY level, name",
                (srow["id"], class_level),
            )]
            sub_desc = srow["description"] or None
            if not sub_desc:
                r = get_dnd().execute(
                    f"""SELECT s.description FROM subclasses s JOIN classes cl ON cl.id = s.class_id
                       WHERE s.name = ? COLLATE NOCASE AND cl.name = ? COLLATE NOCASE AND s.description IS NOT NULL
                       ORDER BY {src_order('s.source_id', rules)} LIMIT 1""",
                    (sub_name, info["name"]),
                ).fetchone()
                sub_desc = r["description"] if r else None
        else:
            cs = find_custom("subclass", sub_name, owner_id, for_request, parent=info["name"])
            if cs:
                subfeats = [{"name": f["name"], "level": f["level"], "description": f.get("description", ""), "subclass_id": -1}
                            for f in cs["data"].get("features") or [] if f.get("level", 1) <= class_level]
                sub_desc = cs["data"].get("description") or None
    def dedupe(rows):
        seen, out = set(), []
        for f in rows:
            key = (f["name"].lower(), f["level"])
            if key not in seen:
                seen.add(key)
                out.append(f)
        return out
    return {"features": dedupe(feats), "subclass_features": dedupe(subfeats), "subclass_desc": sub_desc}


def parse_multiclass(raw):
    try:
        items = json.loads(raw or "[]")
    except (TypeError, ValueError):
        return []
    out = []
    for it in items if isinstance(items, list) else []:
        if isinstance(it, dict) and it.get("class"):
            try:
                lvl = max(1, min(19, int(it.get("level") or 1)))
            except (TypeError, ValueError):
                lvl = 1
            out.append({"class": str(it["class"])[:60], "subclass": str(it.get("subclass") or "")[:80], "level": lvl})
    return out


def multiclass_slots(casters):
    """Spell slots for every spellcasting class together (2024 multiclassing): with one class that casts,
    its own table; with several, their levels added up (full, half rounded up, a third rounded down; the
    2014 half casters halved rounded down) on the full-caster table. Pact Magic is kept apart.
    casters: [(progression, class level)]. Each slot gets a key for the used-slot map."""
    pact = sum(lvl for prog, lvl in casters if prog == "pact")
    others = [(prog, lvl) for prog, lvl in casters if prog and prog != "pact"]
    if len(others) == 1:
        slots = spell_slots(*others[0])
    elif others:
        cl = 0
        for prog, lvl in others:
            cl += lvl if prog == "full" else (lvl + 1) // 2 if prog == "artificer" else lvl // 2 if prog == "1/2" else lvl // 3 if prog == "1/3" else 0
        slots = []
        if cl >= 1:
            row = FULL_CASTER_SLOTS[min(cl, 20) - 1]
            slots = [{"level": i + 1, "count": n, "label": ""} for i, n in enumerate(row) if n]
    else:
        slots = []
    for slot in slots:
        slot["key"] = str(slot["level"])
    if pact:
        for slot in spell_slots("pact", pact):
            slot["key"] = f"p{slot['level']}" if slots else str(slot["level"])
            slots.append(slot)
    return slots


def hit_dice_state(c, pools):
    """Hit Point Dice spent, by die size, kept within each pool (pools: {die: total})."""
    try:
        spent = {int(k): int(v) for k, v in json.loads(c["hit_dice_spent"] or "{}").items()} if "hit_dice_spent" in c.keys() else {}
    except (TypeError, ValueError, AttributeError):
        spent = {}
    if not spent and int(c["hit_dice_used"] or 0) > 0:
        # Older sheets only kept a total: count it against the biggest dice first.
        left = int(c["hit_dice_used"] or 0)
        for die in sorted(pools, reverse=True):
            take = min(left, pools[die])
            if take:
                spent[die] = take
            left -= take
    return {die: max(0, min(pools[die], spent.get(die, 0))) for die in pools}


def save_hit_dice(char_id, spent):
    get_chars().execute(
        "UPDATE characters SET hit_dice_spent = ?, hit_dice_used = ? WHERE id = ?",
        (json.dumps({str(k): v for k, v in spent.items() if v}), sum(spent.values()), char_id),
    )


def custom_background_values(row):
    return {
        "id": row["id"],
        "owner_user_id": row["owner_user_id"],
        "name": row["name"] or "",
        "skills": row["skills"] or "",
        "tools": row["tools"] or "",
        "languages": row["languages"] or "",
        "equipment": row["equipment"] or "",
        "feat": row["feat"] or "",
        "description": row["description"] or "",
    }


def visible_custom_backgrounds(user=None):
    user = user or current_user()
    if not user:
        return []
    db = get_custom_backgrounds()
    if user["role"] == "dm":
        return db.execute(
            "SELECT * FROM custom_backgrounds ORDER BY name COLLATE NOCASE, id"
        ).fetchall()
    return db.execute(
        """SELECT * FROM custom_backgrounds
           WHERE owner_user_id = ? OR owner_user_id IS NULL
           ORDER BY name COLLATE NOCASE, id""",
        (user["id"],),
    ).fetchall()


def can_access_custom_background(row, user=None):
    user = user or current_user()
    return bool(
        row and user and
        (user["role"] == "dm" or row["owner_user_id"] in (None, user["id"]))
    )


def species_row_by_name(name, rules="2024"):
    return get_dnd().execute(
        f"""SELECT * FROM species WHERE name = ? COLLATE NOCASE AND parent_id IS NULL
           ORDER BY {seen_only()} DESC, {src_order('source_id', rules)} LIMIT 1""",
        (name,),
    ).fetchone()


def species_spells(species_id):
    rows = get_dnd().execute(
        """SELECT ss.spell_name, ss.gain_level, ss.note,
                  s.id AS spell_id, s.level AS spell_level, s.school, s.description,
                  s.casting_time, s.range, s.duration, s.concentration, s.ritual
           FROM species_spells ss
           LEFT JOIN spells s ON s.name = ss.spell_name COLLATE NOCASE
           WHERE ss.species_id = ?
           ORDER BY ss.gain_level, ss.spell_name""",
        (species_id,),
    ).fetchall()
    seen, out = set(), []
    for r in rows:
        key = (r["spell_name"].lower(), r["gain_level"])
        if key in seen:
            continue
        seen.add(key)
        out.append(r)
    return out


def proficiency_bonus(level):
    return 2 + (level - 1) // 4


def mod(score):
    return ((score if score is not None else 10) - 10) // 2


def max_spell_level(prog, level):
    """Highest spell level castable at this character level (0 = cantrips only)."""
    if prog == "full":
        return min(9, (level + 1) // 2)
    if prog == "pact":
        return min(5, (level + 1) // 2)
    if prog == "artificer":
        return min(5, (level - 1) // 4 + 1)
    if prog == "1/2":
        return min(5, (level - 1) // 4 + 1) if level >= 2 else 0
    if prog == "1/3":
        cl = (level + 2) // 3 if level >= 3 else 0
        return max((i + 1 for i, n in enumerate(FULL_CASTER_SLOTS[min(cl, 20) - 1]) if n), default=0) if cl >= 1 else 0
    return None


FULL_CASTER_SLOTS = (
    (2, 0, 0, 0, 0, 0, 0, 0, 0),
    (3, 0, 0, 0, 0, 0, 0, 0, 0),
    (4, 2, 0, 0, 0, 0, 0, 0, 0),
    (4, 3, 0, 0, 0, 0, 0, 0, 0),
    (4, 3, 2, 0, 0, 0, 0, 0, 0),
    (4, 3, 3, 0, 0, 0, 0, 0, 0),
    (4, 3, 3, 1, 0, 0, 0, 0, 0),
    (4, 3, 3, 2, 0, 0, 0, 0, 0),
    (4, 3, 3, 3, 1, 0, 0, 0, 0),
    (4, 3, 3, 3, 2, 0, 0, 0, 0),
    (4, 3, 3, 3, 2, 1, 0, 0, 0),
    (4, 3, 3, 3, 2, 1, 0, 0, 0),
    (4, 3, 3, 3, 2, 1, 1, 0, 0),
    (4, 3, 3, 3, 2, 1, 1, 0, 0),
    (4, 3, 3, 3, 2, 1, 1, 1, 0),
    (4, 3, 3, 3, 2, 1, 1, 1, 0),
    (4, 3, 3, 3, 2, 1, 1, 1, 1),
    (4, 3, 3, 3, 3, 1, 1, 1, 1),
    (4, 3, 3, 3, 3, 2, 1, 1, 1),
    (4, 3, 3, 3, 3, 2, 2, 1, 1),
)


def spell_slots(prog, level):
    if prog == "pact":
        slot_level = min(5, (level + 1) // 2)
        count = 1 if level == 1 else 2 if level < 11 else 3 if level < 17 else 4
        return [{"level": slot_level, "count": count, "label": "Pact"}]
    if prog not in ("full", "artificer", "1/2", "1/3"):
        return []
    # Half and third casters: the class tables round up, from the level that first gives slots.
    if level < {"1/2": 2, "1/3": 3}.get(prog, 1):
        return []
    caster_level = level if prog == "full" else (level + 2) // 3 if prog == "1/3" else (level + 1) // 2
    row = FULL_CASTER_SLOTS[min(caster_level, 20) - 1]
    return [{"level": i + 1, "count": count, "label": ""} for i, count in enumerate(row) if count]


def fmt_mod(m):
    return f"+{m}" if m >= 0 else str(m)


def cantrip_dice(raw, base, level):
    """A cantrip's damage dice at a character level (Fire Bolt: 2d10 from level 5)."""
    scaling = raw.get("scalingLevelDice") or []
    for entry in scaling if isinstance(scaling, list) else [scaling]:
        steps = entry.get("scaling") or {}
        if str(steps.get("1")).replace(" ", "") == str(base).replace(" ", ""):
            return max(((int(k), v) for k, v in steps.items() if int(k) <= level), default=(1, base))[1]
    return base


def enrich_spell(spell, spell_dc, spell_atk=None, ability_mod=None, level=1):
    spell = dict(spell)
    raw = json.loads(spell.get("raw_json") or "{}")
    damage = get_dnd().execute(
        "SELECT base_damage, damage_types FROM spell_damage WHERE spell_id = ?",
        (spell["id"],),
    ).fetchone()
    spell["damage_dice"] = damage["base_damage"] if damage else None
    spell["damage_type"] = ", ".join(json.loads(damage["damage_types"] or "[]")) if damage else None
    saves = raw.get("savingThrow") or []
    spell["saving_throw"] = ", ".join(saves).title() if saves else None
    spell["save_dc"] = spell_dc if saves and spell_dc is not None else None
    if spell["level"] == 0 and spell["damage_dice"]:
        spell["damage_dice"] = cantrip_dice(raw, spell["damage_dice"], level)
    spell["attack_roll"] = fmt_mod(spell_atk) if raw.get("spellAttack") and spell_atk is not None else None
    # Healing is only in the text: "2d8 plus your spellcasting ability modifier".
    heal = re.search(r"(\d+d\d+)\s*(?:\+|plus) your spellcasting ability modifier", spell["description"] or "") \
        if "HL" in (raw.get("miscTags") or []) and not spell["damage_dice"] else None
    spell["heal_dice"] = heal.group(1) + (fmt_mod(ability_mod) if ability_mod else "") if heal else None
    return spell


DAMAGE_TYPE_NAMES = {
    "A": "Acid", "B": "Bludgeoning", "C": "Cold", "F": "Fire", "O": "Force", "L": "Lightning",
    "N": "Necrotic", "P": "Piercing", "I": "Poison", "Y": "Psychic", "R": "Radiant",
    "S": "Slashing", "T": "Thunder",
}


class Overrides:
    """Numbers set by hand in the editor (a skill bonus, the spell save DC...). Each one remembers the
    automatic value it replaced. When that automatic value changes (a score, the level, a proficiency
    changed), the hand-set number is dropped and the automatic one is used again, until set again.
    Hand-set numbers feed the ones worked out from them (a modifier set by hand moves its skills).

    submitted: when saving the editor, {key: whole number or None (empty = automatic)}."""

    def __init__(self, stored, submitted=None):
        self.stored = stored if isinstance(stored, dict) else {}
        self.submitted = submitted
        self.out = {}        # what to store: {key: {"value", "base"}}
        self.defaults = {}   # every key's automatic value
        self.values = {}     # keys set by hand: their number

    def __call__(self, key, default):
        self.defaults[key] = default
        if default is None:
            return None
        old = self.stored.get(key) if isinstance(self.stored.get(key), dict) else None
        if self.submitted is not None:
            val = self.submitted.get(key)
            if val is None or val == default:
                return default
            if old and old.get("value") == val and old.get("base") != default:
                return default  # left as it was, but what it was based on changed: automatic again
            self.out[key] = {"value": val, "base": default}
            self.values[key] = val
            return val
        if old and old.get("base") == default and isinstance(old.get("value"), int):
            self.values[key] = old["value"]
            return old["value"]
        return default


OVERRIDE_BONUS = lambda key: not (key in ("pb_plain", "speed", "hitdie") or key.startswith(("spell_dc", "passive:", "slot:", "hd_total")))

HIT_DIE_SIZES = (4, 6, 8, 10, 12, 20)


# Text and details the sheet fills in from the rules: what can be changed for each kind of entry.
# The key starts with the kind: f feature, t species trait, b background, i item, s species spell,
# p spell, k feat, c spellcasting ability, v speed. Hand-written text stays until it is reset; hidden entries can be restored.
AUTO_FIELDS = {
    "f": ("name", "description"),
    "t": ("name", "description"),
    "b": ("skills", "tools", "languages", "ability_desc", "feat", "equipment"),
    "i": ("name", "rarity", "hit_modifier", "damage", "damage_type", "armor_class", "description"),
    "s": ("spell_name", "gain_level", "note"),
    "p": ("name", "school", "casting_time", "range", "components", "duration", "damage_dice", "damage_type",
          "save_dc", "saving_throw", "description"),
    "k": ("name", "prerequisite", "ability", "description"),
    "c": ("casting_ability",),  # c|class: its spellcasting ability
    "v": ("speed_text",),       # v|speed: walking, flying, swimming...
}
AUTO_HIDABLE = ("f", "t", "s")


def auto_key(*parts):
    return "|".join(str(p if p is not None else "").strip().lower() for p in parts)[:300]


def load_auto_text(c):
    try:
        out = json.loads(c["auto_text"] or "{}") if "auto_text" in c.keys() else {}
    except (TypeError, ValueError):
        return {}
    return out if isinstance(out, dict) else {}


class AutoText:
    """Puts a character's hand-written text over what the rules data says, remembering the original."""

    def __init__(self, stored):
        self.stored = stored
        self.entries = {}

    def __call__(self, key, label, row):
        row = dict(row)
        fields = AUTO_FIELDS[key[0]]
        saved = self.stored.get(key) if isinstance(self.stored.get(key), dict) else {}
        values = {f: v for f, v in (saved.get("values") or {}).items() if f in fields}
        orig = {f: "" if row.get(f) is None else str(row[f]) for f in fields}
        row.update(values)
        row["auto_key"], row["auto_edited"], row["auto_hidden"] = key, bool(values), bool(saved.get("hidden"))
        self.entries[key] = {"label": label, "orig": orig, "values": values, "hidden": row["auto_hidden"]}
        return row


def clean_auto_entry(key, raw, orig=None):
    """One submitted change -> (entry or None when nothing differs, error)."""
    fields = AUTO_FIELDS.get(key[:1]) if key[1:2] == "|" else None
    if not fields or not isinstance(raw, dict):
        return None, "That entry cannot be changed."
    values = {}
    for f, v in (raw.get("values") if isinstance(raw.get("values"), dict) else {}).items():
        if f not in fields:
            continue
        v = str(v if v is not None else "").replace("\r\n", "\n").strip()[:20000]
        if orig is not None and v == orig.get(f, "").replace("\r\n", "\n").strip():
            continue
        if v and f in ("damage", "damage_dice") and not DICE_RE.match(v):
            return None, "Damage should look like 1d8+2."
        if v and f == "hit_modifier" and not re.fullmatch(r"[+-]?\d{1,3}", v):
            return None, "The attack bonus should look like +5."
        if v and f in ("gain_level", "armor_class", "save_dc") and not re.fullmatch(r"\d{1,3}", v):
            return None, "Level, Armor Class and Save DC must be whole numbers."
        if f == "casting_ability":
            v = v.capitalize()
            if v not in [lbl for _, lbl in ABILITIES]:
                return None, "Type one of the six abilities, such as Wisdom."
            if orig is not None and v == orig.get(f):
                continue
        if f == "speed_text" and not v:
            continue
        values[f] = v
    entry = {}
    if values:
        entry["values"] = values
    if raw.get("hidden") and key[0] in AUTO_HIDABLE:
        entry["hidden"] = True
    return entry or None, None


def save_submitted_auto_text(db, char_id):
    """The editor's changed texts (the whole set, as JSON). Forms without them leave the stored ones alone."""
    if "auto_text" not in request.form:
        return
    try:
        raw = json.loads(request.form["auto_text"] or "{}")
    except ValueError:
        return
    if not isinstance(raw, dict):
        return
    fresh = db.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
    known = char_view(fresh)["auto_entries"]
    marks, now = submitted_opened().get("auto_text"), load_auto_text(fresh)
    out = {}
    if isinstance(marks, dict):  # texts changed on the sheet since the editor was opened
        for key in set(marks) | set(now):
            if text_mark(raw.get(key)) == marks.get(key, text_mark(None)):
                raw.pop(key, None)
                if key in now:
                    out[key] = now[key]
    for key, entry in list(raw.items())[:600]:
        key = str(key)[:300]
        clean, _ = clean_auto_entry(key, entry, known[key]["orig"] if key in known else None)
        if clean:
            out[key] = clean
    db.execute("UPDATE characters SET auto_text = ? WHERE id = ?", (json.dumps(out), char_id))


def override_groups(v=None):
    """The editor's "Bonuses & numbers" boxes, grouped. Without a character (a new one) every box
    starts empty and automatic."""
    defaults = v["ov_defaults"] if v else {}
    values = v["ov_values"] if v else {}
    def row(key, label):
        d = defaults.get(key)
        if v and d is None and key in ("spell_dc", "spell_atk"):
            return None  # not a spellcaster
        bonus = OVERRIDE_BONUS(key) and key != "pb"
        shown = "auto" if d is None else (fmt_mod(d) if bonus else (f"+{d}" if key == "pb" else str(d)))
        return {"key": key, "label": label, "placeholder": shown,
                "value": values.get(key, "") if key in values else ""}
    # A further spellcasting class has its own DC and attack; a further class its own Hit Point Dice.
    more_casting = []
    for cst in (v["casting"][1:] if v else []):
        more_casting += [(f"spell_dc:{cst['class']}", f"{cst['class']}: Spell Save DC"),
                         (f"spell_atk:{cst['class']}", f"{cst['class']}: Spell Attack Bonus")]
    more_dice = [(k, f"{k.split(':')[1]} Hit Point Dice") for k in defaults if k.startswith("hd_total:")]
    pact = [(k, f"Pact Magic level {k[6:]}") for k in defaults if k.startswith("slot:p")]
    groups = [
        ("Combat & spellcasting", [("pb", "Proficiency Bonus"), ("initiative", "Initiative"), ("speed", "Speed (ft)"),
                                   ("spell_dc", "Spell Save DC"), ("spell_atk", "Spell Attack Bonus")] + more_casting),
        ("Hit Point Dice", [("hitdie", "Die size (6 = d6)"), ("hd_total", "Number of dice")] + more_dice),
        ("Spell slots", [(f"slot:{n}", f"Level {n} slots") for n in range(1, 10)] + pact),
        ("Ability modifiers", [(f"mod:{k}", lbl) for k, lbl in ABILITIES]),
        ("Saving throws", [(f"save:{lbl}", lbl) for _, lbl in ABILITIES]),
        ("Skills", [(f"skill:{s}", s) for s, _ in SKILLS]),
        ("Passive scores", [("passive:Perception", "Passive Perception"), ("passive:Insight", "Passive Insight"),
                            ("passive:Investigation", "Passive Investigation")]),
    ]
    out = []
    for title, rows in groups:
        rows = [r for r in (row(k, l) for k, l in rows) if r]
        if rows:
            out.append({"title": title, "rows": rows, "count": sum(1 for r in rows if r["value"] != "")})
    return out


def submitted_overrides():
    """The editor's hand-set numbers, or None when the form had no such boxes."""
    if not request.form.get("ov_present"):
        return None
    out = {}
    for name, raw in request.form.items():
        if not name.startswith("ov__"):
            continue
        raw = raw.strip().replace("\u2212", "-")
        key = name[4:]
        val = int(raw) if re.fullmatch(r"[+-]?\d{1,4}", raw) else None
        if val is not None and key == "hitdie" and val not in HIT_DIE_SIZES:
            val = None
        if val is not None and key.startswith(("slot:", "hd_total")):
            val = max(0, min(val, 20 if key.startswith("slot:") else 99))
        out[key] = val
    return out


def save_overrides(db, char_id):
    submitted = submitted_overrides()
    if submitted is None:
        return
    fresh = db.execute("SELECT * FROM characters WHERE id = ?", (char_id,)).fetchone()
    v = char_view(fresh, submitted)
    db.execute("UPDATE characters SET overrides = ? WHERE id = ?", (json.dumps(v["ov_store"]), char_id))


def char_view(c, submitted_ov=None):
    level = c["level"]
    try:
        stored_ov = json.loads(c["overrides"] or "{}") if "overrides" in c.keys() else {}
    except (TypeError, ValueError):
        stored_ov = {}
    ov = Overrides(stored_ov, submitted_ov)
    auto = AutoText(load_auto_text(c))
    pb = ov("pb", proficiency_bonus(level))
    scores = {key: (c[key] if c[key] is not None else 10) for key, _ in ABILITIES}
    mods = {key: ov(f"mod:{key}", mod(v)) for key, v in scores.items()}
    save_profs = set(json.loads(c["save_profs"] or "[]"))
    skill_profs = set(json.loads(c["skill_profs"] or "[]"))
    skill_expertise = set(json.loads(c["skill_expertise"] or "[]"))

    saves = {}
    for key, label in ABILITIES:
        m = ov(f"save:{label}", mods[key] + (pb if label in save_profs else 0))
        saves[label] = fmt_mod(m)

    skills = {}
    skill_bonus = {}
    for skill, ability in SKILLS:
        prof = skill in skill_profs
        expertise = prof and skill in skill_expertise
        m = ov(f"skill:{skill}", mods[ability.lower()] + (pb * (2 if expertise else 1) if prof else 0))
        skill_bonus[skill] = m
        skills[skill] = {"ability": ability, "mod": fmt_mod(m), "prof": prof, "expertise": expertise}
    passives = {name: ov(f"passive:{name}", 10 + skill_bonus[name]) for name in ("Perception", "Insight", "Investigation")}

    rules = norm_rules(c["ruleset"])
    owner_id = c["owner_user_id"]
    # Classes: the first one (class_name) and any further ones (multiclass). "level" is the total.
    multiclass = parse_multiclass(c["multiclass"] if "multiclass" in c.keys() else "[]")
    main_level = max(1, level - sum(m["level"] for m in multiclass))
    blocks = []
    for i, entry in enumerate([{"class": c["class_name"], "subclass": c["subclass_name"] or "", "level": main_level}] + multiclass):
        info = class_info(entry["class"], rules, owner_id)
        blk = class_block(info, entry["level"], entry["subclass"], rules, owner_id) if info else \
            {"features": [], "subclass_features": [], "subclass_desc": None}
        cname = info["name"] if info else entry["class"]
        # Text changed by hand, with hidden features left out.
        blk = {**blk, **{part: [f for f in (auto(auto_key("f", cname, entry["subclass"] if part == "subclass_features" else "",
                                                         f["level"], f["name"]), f["name"], f) for f in blk[part])
                                if not f["auto_hidden"]]
                         for part in ("features", "subclass_features")}}
        blocks.append({"class": cname, "subclass": entry["subclass"],
                       "level": entry["level"], "info": info, "main": i == 0, **blk})
    cls = blocks[0]["info"]

    # Spellcasting: each class that casts, with its own ability (the first one can be set by hand).
    casting = []
    for b in blocks:
        how = class_casting(b["info"], b["subclass"], b["level"], rules, mods)
        if how:
            k = how["key"]
            edit = auto(auto_key("c", b["class"]), f"{b['class']} spellcasting",
                        {"casting_ability": next((lbl for kk, lbl in ABILITIES if kk == k), k)})
            k = next((kk for kk, lbl in ABILITIES if lbl == edit["casting_ability"]), k)
            casting.append({"class": b["class"], "level": b["level"], "key": k, "edit": edit, "prog": how["prog"],
                            "limits": how["limits"], "max_level": how["max_level"],
                            "ability": next((lbl for kk, lbl in ABILITIES if kk == k), k),
                            "dc": 8 + pb + mods[k], "atk": pb + mods[k], "spell_list": how["spell_list"]})
    spell_ability_key = casting[0]["key"] if casting else None
    caster_prog = casting[0]["prog"] if casting else None
    spell_dc = ov("spell_dc", casting[0]["dc"] if casting else None)
    spell_atk = ov("spell_atk", casting[0]["atk"] if casting else None)
    if casting:
        casting[0]["dc"], casting[0]["atk"] = spell_dc, spell_atk
    for cst in casting[1:]:
        cst["dc"] = ov(f"spell_dc:{cst['class']}", cst["dc"])
        cst["atk"] = ov(f"spell_atk:{cst['class']}", cst["atk"])
    initiative = ov("initiative", mods["dexterity"])

    # Hit Point Dice: one pool per die size; HP: the first class's die in full at level 1, then the average.
    auto_die = cls["hit_die"] if cls else 8
    die = ov("hitdie", auto_die)
    die_of = lambda b: die if b["main"] else b["info"]["hit_die"] if b["info"] else 8
    pools = {}
    for b in blocks:
        pools[die_of(b)] = pools.get(die_of(b), 0) + b["level"]
    pools = {d: ov("hd_total" if d == die else f"hd_total:d{d}", n) for d, n in pools.items()}
    spent = hit_dice_state(c, pools)
    hit_pools = [{"die": d, "total": t, "used": spent[d], "left": t - spent[d]} for d, t in sorted(pools.items(), reverse=True)]
    suggested_hp = die + mods["constitution"]
    for i, b in enumerate(blocks):
        d = die_of(b)
        suggested_hp += (d // 2 + 1 + mods["constitution"]) * (b["level"] - (1 if i == 0 else 0))

    class_feature_list = [f for b in blocks for f in b["features"]]
    subclass_feature_list = [f for b in blocks for f in b["subclass_features"]]
    subclass_desc = blocks[0]["subclass_desc"]
    class_label = " / ".join(
        (f"{b['class']} {b['level']}" if len(blocks) > 1 else b["class"]) + (f" ({b['subclass']})" if b["subclass"] else "")
        for b in blocks)
    # 2024 multiclassing: 13+ in the main abilities of every class taken (warn only; the DM decides).
    score_of = {lbl: scores[k] for k, lbl in ABILITIES}
    mc_warnings = []
    if multiclass:
        for b in blocks:
            for group in (b["info"] or {}).get("primary") or []:
                if not any(score_of.get(a, 0) >= 13 for a in group):
                    mc_warnings.append(f"{b['class']} needs {' or '.join(group)} 13 or higher to multiclass.")

    traits = []
    species_spells_list = []
    background_info = None
    custom_background = {}
    stored_custom = get_custom_backgrounds().execute(
        "SELECT * FROM custom_backgrounds WHERE id = ?", (c["custom_background_id"],)
    ).fetchone() if c["custom_background_id"] else None
    if stored_custom:
        custom_background = custom_background_values(stored_custom)
        custom_name = custom_background["name"]
    else:
        custom_name = c["background_custom_name"]
    if c["background_custom"] and not stored_custom:
        try:
            custom_background = json.loads(c["background_custom"])
        except (TypeError, ValueError):
            custom_background = {"description": c["background_custom"]}
    elif not stored_custom:
        custom_name = c["background_custom_name"]
    if c["background"] == "__custom__" or custom_background:
        background_info = {
            "name": custom_name or "Custom Background",
            "skills": custom_background.get("skills", ""),
            "tools": custom_background.get("tools", ""),
            "languages": custom_background.get("languages", ""),
            "ability_desc": "", "feat": custom_background.get("feat", ""),
            "equipment": custom_background.get("equipment", ""),
            "feature_name": "", "description": custom_background.get("description", ""),
        }
    elif c["background"]:
        bg = background_row(c["background"], rules)
        if bg:
            background_info = {
                "name": bg["name"],
                "skills": bg["skills"] or "",
                "tools": bg["tools"] or "",
                "languages": bg["languages"] or "",
                "ability_desc": bg["ability_desc"] or "",
                "feat": bg["feat"] or "",
                "equipment": bg["equipment"] or "",
                "feature_name": bg["feature_name"] or "",
                "description": bg["description"] or "",
            }
    if background_info:
        background_info = auto(auto_key("b", background_info["name"]), f"Background: {background_info['name']}", background_info)
    if c["species_name"]:
        sp = species_row_by_name(c["species_name"], rules)
        if sp:
            traits = get_dnd().execute(
                "SELECT name, description FROM species_traits WHERE species_id = ? ORDER BY id",
                (sp["id"],),
            ).fetchall()
            species_spells_list = [
                dict(s) for s in species_spells(sp["id"]) if s["spell_id"] is not None
            ]
        species_row = {"speed_text": species_speed_text(sp), "size": sp["size"]} if sp else None
        if not sp:
            cs = find_custom("species", c["species_name"], owner_id)
            if cs:
                d = cs["data"]
                traits = [{"name": t.get("name", ""), "description": t.get("description", "")} for t in d.get("traits") or []]
                species_row = {"speed_text": f"{int(d.get('speed') or 30)} ft.", "size": d.get("size") or "Medium"}
    else:
        species_row = None
    traits = [auto(auto_key("t", c["species_name"], t["name"]), t["name"], dict(t)) for t in traits]
    traits = [t for t in traits if not t["auto_hidden"]]
    species_spells_list = [auto(auto_key("s", c["species_name"], s["spell_name"]), str(s["spell_name"]).title(), s)
                           for s in species_spells_list]
    species_spells_list = [s for s in species_spells_list if not s["auto_hidden"]]
    for s in species_spells_list:
        s["gain_level"] = int(s["gain_level"]) if str(s["gain_level"] or "").isdigit() else None

    spells = []
    spell_extra = (spell_atk, mods[spell_ability_key] if spell_ability_key else None, level)
    max_lvl = None
    picked = {int(x) for x in json.loads(c["spells_selected"] or "[]") if str(x).isdigit()}
    by_id = {}
    for cst in casting:
        if not cst["spell_list"]:
            continue
        rows = get_dnd().execute(
            """SELECT s.id, s.name, s.level, s.school, s.casting_time, s.range,
                      s.components, s.duration, s.concentration, s.ritual, s.description, s.raw_json,
                      COALESCE(src.name, '') AS source_abbr
               FROM spells s
               JOIN spell_classes sc ON sc.spell_id = s.id
               JOIN classes c2 ON c2.id = sc.class_id
               LEFT JOIN sources src ON src.id = s.source_id
               WHERE c2.name = ? COLLATE NOCASE AND """ + seen_only("s.id") + """
               GROUP BY s.id
               ORDER BY s.level, s.name, """ + src_order("s.source_id", rules),
            (cst["spell_list"],),
        ).fetchall()
        # One copy of each spell: the character's ruleset's, unless the other copy is the one picked.
        firsts = set()
        ml = max_spell_level(cst["prog"], cst["level"])
        if ml is not None:
            max_lvl = ml if max_lvl is None else max(max_lvl, ml)
        for sp_row in rows:
            key = (sp_row["name"].lower(), sp_row["level"])
            if key in firsts and sp_row["id"] not in picked:
                continue
            firsts.add(key)
            castable = ml is None or sp_row["level"] <= ml
            if sp_row["id"] in by_id:  # on more than one class's list: castable if any class can
                by_id[sp_row["id"]]["castable"] = by_id[sp_row["id"]]["castable"] or castable
            else:
                by_id[sp_row["id"]] = {**enrich_spell(sp_row, spell_dc, *spell_extra), "castable": castable}
    spells = sorted(by_id.values(), key=lambda x: (x["level"], x["name"].lower()))

    selected_ids = [int(x) for x in json.loads(c["spells_selected"] or "[]") if str(x).isdigit()]
    granted_species_ids = [
        int(s["spell_id"]) for s in species_spells_list
        if s["spell_id"] is not None and (s["gain_level"] is None or s["gain_level"] <= level)
    ]
    chosen_spell_ids = set(selected_ids)
    selected_ids = list(dict.fromkeys(selected_ids + granted_species_ids))
    known_spells = []
    if selected_ids:
        marks = ",".join("?" for _ in selected_ids)
        known_spells = [dict(r) for r in get_dnd().execute(
            f"""SELECT s.id, s.name, s.level, s.school, s.casting_time, s.range,
                       s.components, s.duration, s.concentration, s.ritual, s.description, s.raw_json,
                       COALESCE(src.name, '') AS source_abbr
                FROM spells s
                LEFT JOIN sources src ON src.id = s.source_id
                WHERE s.id IN ({marks}) ORDER BY s.level, s.name""",
            selected_ids,
        ).fetchall()]
        known_spells = [enrich_spell(s, spell_dc, *spell_extra) for s in known_spells]
        known_spells = [auto(f"p|{s['id']}", s["name"], s) for s in known_spells]

    selected_item_ids = [int(x) for x in json.loads(c["items_selected"] or "[]") if str(x).isdigit()]
    attuned_item_ids = {int(x) for x in json.loads(c["items_attuned"] or "[]") if str(x).isdigit()}
    items = []
    attuned_items = []
    if selected_item_ids:
        marks = ",".join("?" for _ in selected_item_ids)
        items = [dict(r) for r in get_dnd().execute(
            f"""SELECT i.id, i.name, i.kind, i.item_type, i.rarity, i.requires_attunement,
                       i.description, w.damage, w.damage_type, w.bonus AS hit_modifier,
                       a.armor_class, wi.tier, i.raw_json
                FROM items i
                LEFT JOIN weapons w ON w.item_id = i.id
                LEFT JOIN armor a ON a.item_id = i.id
                LEFT JOIN wondrous_items wi ON wi.item_id = i.id
                WHERE i.id IN ({marks}) ORDER BY i.name""",
            selected_item_ids,
        ).fetchall()]
        for item in items:
            item["damage_type"] = DAMAGE_TYPE_NAMES.get(item["damage_type"], item["damage_type"])
        items = [auto(f"i|{item['id']}", item["name"], item) for item in items]
        attuned_items = [item for item in items if item["id"] in attuned_item_ids][:3]
    armor = [(item["id"], armor_of(item)) for item in items]
    worn = worn_items(c, armor)
    for item, (_, a) in zip(items, armor):
        item.pop("raw_json", None)
        item["slot"] = a["slot"] if a else ""
        item["worn"] = item["id"] in worn
        item["worn_bonus"] = worn.get(item["id"], 0)
    ac_auto = automatic_ac(c, mods, items=[(i["id"], i["name"], a) for i, (_, a) in zip(items, armor)], worn=worn)
    non_attuned_items = [item for item in items if item not in attuned_items]

    attacks = [
        {"name": item["name"], "hit_modifier": item["hit_modifier"],
         "damage": item["damage"], "damage_type": item["damage_type"],
         "description": item["description"]}
        for item in items if item["damage"]
    ]
    for spell in known_spells:
        if spell["level"] == 0:
            if spell["damage_dice"]:
                attacks.append({
                    "name": spell["name"], "hit_modifier": fmt_mod(spell_atk) if spell_atk is not None else None,
                    "damage": spell["damage_dice"],
                    "damage_type": spell["damage_type"],
                    "description": spell["description"],
                })

    char_feats = [auto(f"k|{f['uid']}", f["name"], f) for f in feats_for_view(c)]
    custom_items = load_custom_items(c)
    custom_weapons = [i for i in custom_items if i["type"] == "weapon"]
    custom_wondrous = [i for i in custom_items if i["type"] == "wondrous"]
    custom_consumables = [i for i in custom_items if i["type"] == "consumable"]
    weapon_items = [i for i in items if i["damage"]]
    other_items = [i for i in items if not i["damage"]]

    speed_row = auto("v|speed", "speed", {"speed_text": species_row["speed_text"] if species_row and species_row["speed_text"] else "30 ft."})
    speed_ft = ov("speed", speed_feet(speed_row["speed_text"]) or 30)

    used_slots = json.loads(c["spell_slots_used"] or "{}")
    by_key = {sl["key"]: sl for sl in multiclass_slots([(cst["prog"], cst["level"]) for cst in casting])}
    for key in [str(n) for n in range(1, 10)] + [k for k in by_key if k.startswith("p")]:
        count = ov(f"slot:{key}", by_key[key]["count"] if key in by_key else 0)
        if key in by_key:
            by_key[key]["count"] = count
        elif count:
            by_key[key] = {"level": int(key), "count": count, "label": "", "key": key}
    available_slots = sorted((sl for sl in by_key.values() if sl["count"] > 0),
                             key=lambda sl: (sl["label"] == "Pact", sl["level"]))
    for slot in available_slots:
        slot["used"] = min(max(int(used_slots.get(slot["key"], 0)), 0), slot["count"])

    levels_picked = [s["level"] for s in known_spells if s["id"] in chosen_spell_ids]
    spell_plan = autocalc.count_picks(autocalc.spell_plan(casting, available_slots), levels_picked)

    return {
        "row": c,
        "ac": {"auto": c["armor_class"] is None, **ac_auto},
        "spell_plan": spell_plan,
        "pb": pb,
        "scores": scores,
        "mods": {k: fmt_mod(v) for k, v in mods.items()},
        "saves": saves,
        "save_profs": save_profs,
        "skills": skills,
        "passives": passives,
        "spell_ability": next((lbl for k, lbl in ABILITIES if k == spell_ability_key), None),
        "spell_dc": spell_dc,
        "spell_atk": spell_atk,
        "caster_prog": caster_prog,
        "hit_die": f"1d{die}",
        "suggested_hp": suggested_hp,
        "features": class_feature_list,
        "subclass_features": subclass_feature_list,
        "subclass_desc": subclass_desc,
        "traits": traits,
        "species_info": species_row,
        "species_spells": species_spells_list,
        "background_info": background_info,
        "known_spells": known_spells,
        "chosen_spell_ids": chosen_spell_ids,
        "equipment_items": items,
        "non_attuned_items": non_attuned_items,
        "attuned_items": attuned_items,
        "attacks": attacks,
        "feats": char_feats,
        "custom_weapons": custom_weapons,
        "custom_wondrous": custom_wondrous,
        "custom_consumables": custom_consumables,
        "weapon_items": weapon_items,
        "other_items": other_items,
        "attuned_ids": attuned_item_ids,
        "attuned_count": len(attuned_items) + sum(1 for i in custom_items if i.get("attuned")),
        "max_spell_level": max_lvl,
        "spell_slots": available_slots,
        "spell_slots_used": used_slots,
        "spells": [dict(s) for s in spells],
        "initiative": fmt_mod(initiative),
        "hit_die_faces": die,
        "hit_dice_total": sum(p["total"] for p in hit_pools),
        "hit_dice_left": sum(p["left"] for p in hit_pools),
        "hit_pools": hit_pools,
        "class_blocks": blocks,
        "class_label": class_label,
        "casting": casting,
        "multiclass": multiclass,
        "main_level": main_level,
        "mc_warnings": mc_warnings,
        "exhaustion": min(max(int(c["exhaustion"] or 0), 0), 6),
        "exhaustion_rules": exhaustion_rules(rules),
        "ruleset": rules,
        "speed_ft": speed_ft,
        "speed_text": f"{speed_ft} ft." if "speed" in ov.values else
                      speed_row["speed_text"],
        "speed_row": speed_row,
        "ov_defaults": ov.defaults,
        "ov_values": ov.values,
        "ov_store": ov.out,
        "auto_entries": auto.entries,
        # Hover text for numbers set by hand, with the automatic value they replace.
        "hand": {k: f"Set by hand in the editor (automatic: {fmt_mod(ov.defaults[k]) if OVERRIDE_BONUS(k) and k != 'pb' else ov.defaults[k]})"
                 for k in ov.values},
    }


def exhaustion_rules(rules="2024"):
    """The Exhaustion rule of a ruleset from the rules glossary, and what it says for each level.
    2024: the numbers are read from the rule text (D20 Tests, Speed, the level that kills).
    2014: the six-level table in the rule text."""
    rules = norm_rules(rules)
    abbr = "XPHB" if rules == "2024" else "PHB"
    row = get_dnd().execute(
        """SELECT g.description FROM rules_glossary g JOIN sources s ON s.id = g.source_id
           WHERE g.term = 'Exhaustion' AND g.category = 'Condition' AND s.abbr = ?""",
        (abbr,),
    ).fetchone()
    text = (row["description"] if row else "") or ""
    levels = []
    if rules == "2014":
        effects = {int(m.group(1)): m.group(2).strip() for m in re.finditer(r"^\|\s*(\d)\s*\|\s*([^|]+?)\s*\|", text, re.M)}
        for level in range(1, 7):
            if level == 6:
                levels.append({"level": 6, "effect": "You die"})
                continue
            parts = [effects[n] for n in range(1, level + 1) if n in effects]
            levels.append({"level": level, "effect": ", ".join(parts)})
    else:
        num = lambda pattern: int(m.group(1)) if (m := re.search(pattern, text, re.I)) else None
        d20 = num(r"roll is reduced by (\d+) times your Exhaustion level")
        speed = num(r"reduced by a number of feet equal to (\d+) times your Exhaustion level")
        dies = num(r"You die if your Exhaustion level is (\d+)") or 6
        for level in range(1, dies + 1):
            if level == dies:
                effect = "You die"
            else:
                parts = []
                if d20:
                    parts.append(f"D20 Tests reduced by {d20 * level}")
                if speed:
                    parts.append(f"Speed reduced by {speed * level} ft")
                effect = ", ".join(parts)
            levels.append({"level": level, "effect": effect})
    return {"levels": levels, "ruleset": rules, "text": text,
            "book": "2024 rules" if rules == "2024" else "2014 rules"}


@app.get("/api/rules/exhaustion")
@login_required
def api_exhaustion_rules():
    return exhaustion_rules(request.args.get("rules") or "2024")


def speed_feet(text):
    m = re.search(r"(\d+)\s*(?:ft|feet)", text or "", re.I)
    return int(m.group(1)) if m else None


def form_data():
    data = {k: request.form.get(k, "").strip() for k in request.form}
    ints = {}
    for field in ("level", "xp", "armor_class", "hp_max", "hp_current", "hp_temp",
                  "strength", "dexterity", "constitution", "intelligence", "wisdom",
                  "charisma", "cp", "sp", "ep", "gp", "pp"):
        raw = data.get(field, "")
        ints[field] = min(int(raw), 999_999_999) if re.fullmatch(r"[0-9]+", raw[:40]) else None
    save_profs = json.dumps(request.form.getlist("save_profs"))
    skill_profs = json.dumps(request.form.getlist("skill_profs"))
    skill_expertise = [skill for skill in request.form.getlist("skill_expertise")
                       if skill in request.form.getlist("skill_profs")]
    custom_background = json.dumps({
        "skills": ", ".join(skill for skill in (
            request.form.get("background_custom_skill_1", "").strip(),
            request.form.get("background_custom_skill_2", "").strip(),
        ) if skill),
        "tools": request.form.get("background_custom_tools", "").strip(),
        "languages": request.form.get("background_custom_languages", "").strip(),
        "equipment": request.form.get("background_custom_equipment", "").strip(),
        "feat": request.form.get("background_custom_feat", "").strip(),
        "description": request.form.get("background_custom_description", "").strip(),
    }) if request.form.get("background") == "__custom__" else ""
    data["ruleset"] = norm_rules(request.form.get("ruleset"))
    # The Level box is the first class's level; the character's level adds the other classes.
    main_level = max(1, min(20, ints.get("level") or 1))
    extra = multiclass_from_form(data.get("class_name", ""), main_level, data["ruleset"])
    ints["level"] = main_level + sum(m["level"] for m in extra)
    data["multiclass"] = json.dumps(extra)
    data["background_custom"] = custom_background
    data["background_custom_name"] = request.form.get("background_custom_name", "").strip()
    return data, ints, save_profs, skill_profs, json.dumps(skill_expertise)


def multiclass_from_form(main_class, main_level, rules):
    """Further classes from the editor (JSON in the "multiclass" field): known classes only (rules
    data or the person's homebrew), each once, and at most 20 levels in all."""
    out = []
    for m in parse_multiclass(request.form.get("multiclass", "[]"))[:12]:
        name = m["class"].strip()
        if not name or name.casefold() == (main_class or "").casefold():
            continue
        if any(o["class"].casefold() == name.casefold() for o in out):
            continue
        info = class_info(name, rules, for_request=True)
        if not info:
            continue
        out.append({"class": info["name"], "subclass": m["subclass"].strip(), "level": m["level"]})
    room = 20 - main_level
    for o in out:
        o["level"] = max(0, min(o["level"], room))
        room -= o["level"]
    return [o for o in out if o["level"] >= 1]


def class_meta():
    """What the editor needs about each class for multiclassing: main abilities (13+), what it gives
    as a second class, its Hit Die. Official classes and the person's homebrew."""
    out = {}
    for r in canonical_classes():
        facts = class_facts(class_row(r["name"]))
        out[r["name"]] = {"primary": facts["primary"], "mc_profs": facts["mc_profs"],
                          "hit_die": facts["hit_die"], "custom": False}
    for cu in custom_list(for_request=True):
        if cu["kind"] == "class" and cu["name"] not in out:
            d = cu["data"]
            out[cu["name"]] = {"primary": [[a] for a in d.get("primary") or []], "mc_profs": d.get("mc_profs") or "",
                               "hit_die": int(d.get("hit_die") or 8), "custom": True, "id": cu["id"]}
    return out


def public_custom(row, user=None):
    user = user or current_user()
    return {"id": row["id"], "kind": row["kind"], "name": row["name"], "parent": row["parent"] or "",
            "data": row["data"], "mine": bool(user) and row["owner_user_id"] == user["id"],
            "can_edit": bool(user) and (user["role"] == "dm" or row["owner_user_id"] in (None, user["id"]))}


def sync_custom_background(db, char_id, data, owner_id):
    if data.get("background") != "__custom__":
        db.execute("UPDATE characters SET custom_background_id = NULL WHERE id = ?", (char_id,))
        return
    values = json.loads(data.get("background_custom") or "{}")
    custom_db = get_custom_backgrounds()
    custom_id = data.get("custom_background_id", "").strip()
    row = custom_db.execute(
        "SELECT * FROM custom_backgrounds WHERE id = ?",
        (int(custom_id),),
    ).fetchone() if custom_id.isdigit() else None
    if custom_id and not can_access_custom_background(row):
        abort(404)
    if row:
        values = custom_background_values(row)
        db.execute(
            "UPDATE characters SET custom_background_id = ?, background_custom = ?, background_custom_name = ? WHERE id = ?",
            (row["id"], json.dumps(values), values["name"], char_id),
        )
        return
    cur = custom_db.execute(
        """INSERT INTO custom_backgrounds
           (owner_user_id, name, skills, tools, languages, equipment, feat, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (owner_id, data.get("background_custom_name", ""),
         values.get("skills", ""), values.get("tools", ""), values.get("languages", ""),
         values.get("equipment", ""), values.get("feat", ""), values.get("description", "")),
    )
    custom_db.commit()
    db.execute(
        "UPDATE characters SET custom_background_id = ?, background_custom = ?, background_custom_name = ? WHERE id = ?",
        (cur.lastrowid, json.dumps(values), data.get("background_custom_name", ""), char_id),
    )


def selected_item_ids():
    return [int(value) for value in request.form.getlist("items_selected")
            if value.strip().isdigit()]


def attuned_item_ids(selected):
    return [int(value) for value in request.form.getlist("items_attuned")
            if value.strip().isdigit() and int(value) in selected][:3]


def chosen_items(ids):
    """The editor's list of carried items, in the order they were added."""
    ids = list(dict.fromkeys(int(i) for i in ids if str(i).isdigit()))
    if not ids:
        return []
    rows = {r["id"]: r for r in get_dnd().execute(
        f"""SELECT i.id, i.name, i.kind, i.rarity, i.requires_attunement, COALESCE(src.name, '') AS source,
                   w.damage, w.damage_type, i.raw_json, i.description, a.armor_class
            FROM items i LEFT JOIN weapons w ON w.item_id = i.id LEFT JOIN armor a ON a.item_id = i.id
            LEFT JOIN sources src ON src.id = i.source_id
            WHERE i.id IN ({",".join("?" for _ in ids)})""", ids)}
    return [item_for_picker(rows[i]) for i in ids if i in rows]


def item_for_picker(row):
    """An item as the search and the editor's list need it; "slot" says how it is worn, if it is."""
    out = dict(row)
    a = armor_of(out)
    out.pop("raw_json")
    out.pop("description")
    return {**out, "damage_type": DAMAGE_TYPE_NAMES.get(out["damage_type"], out["damage_type"]),
            "slot": a["slot"] if a else ""}


def chosen_spells(ids):
    """The editor's list of picked spells."""
    ids = list(dict.fromkeys(int(i) for i in ids if str(i).isdigit()))
    if not ids:
        return []
    return [{**dict(r), "school": SPELL_SCHOOLS.get(r["school"], r["school"] or "")} for r in get_dnd().execute(
        f"""SELECT s.id, s.name, s.level, s.school, s.concentration, s.ritual, COALESCE(src.name, '') AS source_abbr
            FROM spells s LEFT JOIN sources src ON src.id = s.source_id
            WHERE s.id IN ({",".join("?" for _ in ids)}) ORDER BY s.level, s.name""", ids)]


def armor_of(item):
    """autocalc.armor_info for an item row that has raw_json and description."""
    try:
        raw = json.loads(item["raw_json"] or "{}")
    except (TypeError, ValueError):
        raw = {}
    raw["_text"] = item["description"] or ""
    return autocalc.armor_info(item, raw)


def armor_rows(ids):
    """[(id, name, armor_info)] for item ids, in their order."""
    ids = list(dict.fromkeys(int(i) for i in ids if str(i).isdigit()))[:500]
    if not ids:
        return []
    rows = {r["id"]: dict(r) for r in get_dnd().execute(
        f"""SELECT i.id, i.name, i.requires_attunement, i.description, i.raw_json, a.armor_class
            FROM items i LEFT JOIN armor a ON a.item_id = i.id
            WHERE i.id IN ({",".join("?" for _ in ids)})""", ids)}
    return [(i, rows[i]["name"], armor_of(rows[i])) for i in ids if i in rows]


def worn_items(c, infos):
    """{item id: extra bonus} a character wears. infos: [(id, armor_info)]."""
    stored = c["items_worn"] if "items_worn" in c.keys() else None
    if stored is None:
        order = {i: n for n, i in enumerate(_json_list(c["items_selected"]))}
        return autocalc.default_worn(sorted(infos, key=lambda x: order.get(x[0], 999)))
    try:
        return autocalc.clean_worn(json.loads(stored or "{}"), infos)
    except ValueError:
        return {}


def hand_mods(c):
    """The six ability modifiers, with any set by hand."""
    try:
        ov = Overrides(json.loads(c["overrides"] or "{}"))
    except (TypeError, ValueError):
        ov = Overrides({})
    return {key: ov(f"mod:{key}", mod(c[key])) for key, _ in ABILITIES}


def species_trait_texts(name, rules, owner_id=None, for_request=False):
    if not name:
        return []
    sp = species_row_by_name(name, rules)
    if sp:
        return [(t["name"], t["description"]) for t in get_dnd().execute(
            "SELECT name, description FROM species_traits WHERE species_id = ?", (sp["id"],))]
    cs = find_custom("species", name, owner_id, for_request)
    return [(t.get("name"), t.get("description")) for t in cs["data"].get("traits") or []] if cs else []


def automatic_ac(c, mods=None, items=None, worn=None):
    """The Armor Class worked out for a saved character, whether or not one is typed in."""
    if items is None:
        texts = load_auto_text(c)
        items = []
        for i, name, a in armor_rows(_json_list(c["items_selected"])):
            hand = ((texts.get(f"i|{i}") or {}).get("values") or {}) if isinstance(texts.get(f"i|{i}"), dict) else {}
            if a and a["slot"] in ("armor", "shield") and str(hand.get("armor_class") or "").isdigit():
                a = {**a, "ac": int(hand["armor_class"])}
            items.append((i, hand.get("name") or name, a))
        worn = worn_items(c, [(i, a) for i, _, a in items])
    multiclass = parse_multiclass(c["multiclass"])
    main = max(1, c["level"] - sum(m["level"] for m in multiclass))
    return autocalc.armor_class(
        mods or hand_mods(c), items, worn, {int(x) for x in _json_list(c["items_attuned"]) if str(x).isdigit()},
        [(c["class_name"] or "", c["subclass_name"] or "", main)] + [(m["class"], m["subclass"], m["level"]) for m in multiclass],
        [f.get("name") for f in _json_list(c["feats"]) if isinstance(f, dict)],
        species_trait_texts(c["species_name"], norm_rules(c["ruleset"]), c["owner_user_id"]))


def armor_bonuses(c):
    """Extra bonuses given to armor and Shields, {item id: bonus}: kept while the item is not worn."""
    try:
        kept = json.loads(c["items_worn"] or "{}").get("bonus") if c is not None else {}
        return {int(k): int(v) for k, v in (kept or {}).items()}
    except (TypeError, ValueError, AttributeError):
        return {}


def worn_json(worn, kept):
    return json.dumps({**worn, "bonus": {k: v for k, v in kept.items() if v}})


def submitted_worn(selected, c=None, opened=None):
    """The editor's worn items as JSON text. Armor put on there gets back the bonus it had."""
    try:
        raw = json.loads(request.form.get("items_worn") or "{}")
    except ValueError:
        raw = {}
    if isinstance(opened, dict) and isinstance(raw, dict):  # only what the editor put on or took off
        sent, was = ({str(k): v for k, v in d.items()} for d in (raw, opened))
        now = {str(k): v for k, v in worn_items(c, [(i, a) for i, _, a in armor_rows(_json_list(c["items_selected"]))]).items()}
        if sent == was:
            raw = now
    kept = {k: v for k, v in armor_bonuses(c).items() if k in selected}
    worn = autocalc.clean_worn(raw, [(i, a) for i, _, a in armor_rows(selected)])
    return worn_json({k: v or kept.get(k, 0) for k, v in worn.items()}, kept)


# Text kept on the sheet itself (the Backstory tab), not in the edit form: saving the form leaves them alone.
SHEET_ONLY_FIELDS = {"personality_traits", "ideals", "bonds", "flaws", "backstory", "appearance", "allies", "notes"}

CHAR_FIELDS = [
    "name", "player_name", "ruleset", "class_name", "subclass_name", "multiclass", "level", "species_name",
    "background", "background_custom_name", "alignment", "xp", "armor_class", "hp_max", "hp_current", "hp_temp",
    "background_custom",
    "strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma",
    "attacks", "equipment", "cp", "sp", "ep", "gp", "pp",
    "personality_traits", "ideals", "bonds", "flaws", "backstory", "appearance",
    "allies", "notes",
]


# The editor sends back what it showed when it was opened. Whatever was not changed in it is left as it
# is on the sheet now: HP lost, gold spent or a spell added meanwhile is not undone by saving.
def opened_values(c):
    texts = load_auto_text(c)
    return {
        **{f: c[f] for f in CHAR_FIELDS if f not in SHEET_ONLY_FIELDS},
        "spells": [int(i) for i in _json_list(c["spells_selected"]) if str(i).isdigit()],
        "items": [int(i) for i in _json_list(c["items_selected"]) if str(i).isdigit()],
        "attuned": [int(i) for i in _json_list(c["items_attuned"]) if str(i).isdigit()],
        "worn": worn_items(c, [(i, a) for i, _, a in armor_rows(_json_list(c["items_selected"]))]),
        "auto_text": {k: text_mark(v) for k, v in texts.items()},
    }


def text_mark(entry):
    return hashlib.md5(json.dumps(entry, sort_keys=True).encode("utf-8")).hexdigest()


def submitted_opened():
    try:
        out = json.loads(request.form.get("opened") or "{}")
    except ValueError:
        return {}
    return out if isinstance(out, dict) else {}


def same_value(a, b):
    a, b = ("" if v is None else str(v).replace("\r\n", "\n").strip() for v in (a, b))
    return a == b


def merged_ids(now, opened, sent):
    """The ids on the sheet now, with what the editor added and removed."""
    if not isinstance(opened, list):
        return sent
    now = [int(i) for i in now if str(i).isdigit()]
    return [i for i in now if i in sent or i not in opened] + [i for i in sent if i not in opened and i not in now]


def selected_spell_ids():
    return [int(s) for s in request.form.getlist("spells_selected") if s.strip().isdigit()]


@app.context_processor
def inject_globals():
    user = current_user()
    return {
        "current_user": user,
        "is_dm_user": bool(user and user["role"] == "dm"),
    }


@app.route("/")
@login_required
def index():
    user = current_user()
    db = get_chars()
    if user["role"] == "dm":
        chars = db.execute(
            """SELECT c.*, u.username AS owner_username
               FROM characters c
               LEFT JOIN users u ON u.id = c.owner_user_id
               WHERE COALESCE(c.campaign_id, '') = ?
               ORDER BY c.created_at DESC""",
            (current_campaign(),),
        ).fetchall()
    else:
        chars = db.execute(
            """SELECT c.*, u.username AS owner_username
               FROM characters c
               LEFT JOIN users u ON u.id = c.owner_user_id
               WHERE c.owner_user_id = ? AND COALESCE(c.campaign_id, '') = ?
               ORDER BY c.created_at DESC""",
            (user["id"], current_campaign()),
        ).fetchall()
    custom_backgrounds = []
    for background in visible_custom_backgrounds(user):
        item = dict(background)
        usage = db.execute(
            """SELECT id, name FROM characters
               WHERE custom_background_id = ? ORDER BY name COLLATE NOCASE LIMIT 1""",
            (background["id"],),
        ).fetchone()
        item["character_id"] = usage["id"] if usage else None
        item["character_name"] = usage["name"] if usage else ""
        custom_backgrounds.append(item)
    return render_template("index.html", chars=chars, custom_backgrounds=custom_backgrounds)


@app.post("/custom-background/<int:background_id>/delete")
@login_required
def delete_custom_background(background_id):
    user = current_user()
    db = get_chars()
    custom_db = get_custom_backgrounds()
    row = custom_db.execute(
        "SELECT * FROM custom_backgrounds WHERE id = ?", (background_id,)
    ).fetchone()
    if not can_access_custom_background(row, user):
        abort(404)
    db.execute(
        """UPDATE characters
           SET custom_background_id = NULL, background = '', background_custom = '',
               background_custom_name = ''
           WHERE custom_background_id = ?""",
        (background_id,),
    )
    custom_db.execute("DELETE FROM custom_backgrounds WHERE id = ?", (background_id,))
    custom_db.commit()
    db.commit()
    return redirect(url_for("index"))


@app.route("/api/custom-backgrounds", methods=["GET", "POST"])
@login_required
def api_custom_backgrounds():
    user = current_user()
    custom_db = get_custom_backgrounds()
    if request.method == "GET":
        return {"backgrounds": [custom_background_values(row) for row in visible_custom_backgrounds(user)]}

    payload = json_body() or request.form
    fields = {
        key: str(payload.get(key, "") or "").strip()
        for key in ("name", "skills", "tools", "languages", "equipment", "feat", "description")
    }
    background_id = str(payload.get("id", "") or "").strip()
    if not fields["name"]:
        return {"error": "A custom background name is required."}, 400
    if background_id.isdigit():
        row = custom_db.execute(
            "SELECT * FROM custom_backgrounds WHERE id = ?", (int(background_id),)
        ).fetchone()
        if not can_access_custom_background(row, user):
            abort(404)
        custom_db.execute(
            """UPDATE custom_backgrounds
               SET name = ?, skills = ?, tools = ?, languages = ?, equipment = ?, feat = ?, description = ?
               WHERE id = ?""",
            (*[fields[key] for key in ("name", "skills", "tools", "languages", "equipment", "feat", "description")],
             int(background_id)),
        )
        saved = custom_db.execute(
            "SELECT * FROM custom_backgrounds WHERE id = ?", (int(background_id),)
        ).fetchone()
    else:
        cur = custom_db.execute(
            """INSERT INTO custom_backgrounds
               (owner_user_id, name, skills, tools, languages, equipment, feat, description)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (user["id"], *[fields[key] for key in
                           ("name", "skills", "tools", "languages", "equipment", "feat", "description")]),
        )
        saved = custom_db.execute(
            "SELECT * FROM custom_backgrounds WHERE id = ?", (cur.lastrowid,)
        ).fetchone()
    custom_db.commit()
    return custom_background_values(saved)


@app.route("/create", methods=["GET", "POST"])
@login_required
def create():
    if request.method == "POST":
        data, ints, save_profs, skill_profs, skill_expertise = form_data()
        db = get_chars()
        cols = list(CHAR_FIELDS)
        values = []
        for f in cols:
            if f in ints:
                values.append(ints[f])
            elif f == "name":
                values.append(data.get("name") or "Unnamed")
            else:
                values.append(data.get(f, ""))
        cols += ["save_profs", "skill_profs"]
        values += [save_profs, skill_profs]
        cols += ["skill_expertise"]
        values += [skill_expertise]
        cols += ["spells_selected"]
        values += [json.dumps(selected_spell_ids())]
        selected = selected_item_ids()
        cols += ["items_selected", "items_attuned"]
        values += [json.dumps(selected), json.dumps(attuned_item_ids(selected))]
        if "items_worn" in request.form:
            cols += ["items_worn"]
            values += [submitted_worn(selected)]
        user = current_user()
        owner_id = request.form.get("owner_user_id", "").strip()
        if user["role"] == "dm" and owner_id.isdigit() and db.execute("SELECT 1 FROM users WHERE id = ?", (int(owner_id),)).fetchone():
            cols += ["owner_user_id"]
            values += [int(owner_id)]
        else:
            cols += ["owner_user_id"]
            values += [user["id"]]
        cols += ["campaign_id", "id"]
        values += [current_campaign(), db.execute(
            """SELECT MAX(COALESCE((SELECT MAX(id) FROM characters), 0),
                          COALESCE((SELECT last FROM used_ids WHERE name = 'characters'), 0)) + 1""").fetchone()[0]]
        cur = db.execute(
            f"INSERT INTO characters ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})",
            values,
        )
        sync_custom_background(db, cur.lastrowid, data, int(owner_id) if owner_id.isdigit() and user["role"] == "dm" else user["id"])
        save_overrides(db, cur.lastrowid)
        save_submitted_auto_text(db, cur.lastrowid)
        db.commit()
        return redirect(url_for("sheet", char_id=cur.lastrowid))
    return render_template(
        "form.html", char=None, classes=canonical_classes(),
        species=canonical_species(), backgrounds=canonical_backgrounds(),
        alignments=ALIGNMENTS,
        abilities=ABILITIES, skills=SKILLS, save_profs=set(), skill_profs=set(), skill_expertise=set(),
        selected_spells=[], users=get_chars().execute("SELECT id, username FROM users ORDER BY username").fetchall(),
        chosen_items=[], attuned_items=[], worn_items={}, custom_attuned=0, chosen_spells=[], auto_text={},
        custom_backgrounds=visible_custom_backgrounds(),
        ov_groups=override_groups(),
        main_level=1, multiclass=[], class_meta=class_meta(),
        custom_entries=[public_custom(r) for r in custom_list(for_request=True)],
    )


@app.route("/character/<int:char_id>")
@login_required
def sheet(char_id):
    c = load_character_or_403(char_id)
    return render_template("sheet.html", v=char_view(c))


@app.post("/character/<int:char_id>/hp")
@login_required
def update_sheet_hp(char_id):
    c = load_character_or_403(char_id)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return {"error": "Expected a JSON object."}, 400
    changed = {}  # only what was sent: the rest may have been changed elsewhere since this sheet was opened
    for field in ("armor_class", "hp_current", "hp_temp"):
        if field not in payload:
            continue
        value = payload.get(field)
        if value is None or str(value) == "":
            changed[field] = None if field in ("armor_class", "hp_current") else 0
            continue
        try:
            parsed = int(value)
        except (TypeError, ValueError):
            return {"error": "Character values must be whole numbers."}, 400
        if not 0 <= parsed <= 9999:
            return {"error": "Character values go from 0 to 9999."}, 400
        changed[field] = parsed
    if "heroic_inspiration" in payload:
        if payload["heroic_inspiration"] not in (0, 1, False, True):
            return {"error": "Invalid Heroic Inspiration value."}, 400
        changed["heroic_inspiration"] = int(bool(payload["heroic_inspiration"]))
    if changed:
        get_chars().execute(f"UPDATE characters SET {', '.join(f'{k} = ?' for k in changed)} WHERE id = ?",
                            (*changed.values(), char_id))
        get_chars().commit()
        c = load_character_or_403(char_id)
    # An empty Armor Class is the automatic one.
    return {**{k: c[k] for k in ("armor_class", "hp_current", "hp_temp", "heroic_inspiration")},
            "ac": {"auto": c["armor_class"] is None, **automatic_ac(c)}}


@app.route("/character/<int:char_id>/vitals", methods=["GET", "POST"])
@login_required
def character_vitals(char_id):
    """Current and temporary HP only, so the battle board can change them without touching other fields."""
    c = load_character_or_403(char_id)
    if request.method == "POST":
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return {"error": "Expected a JSON object."}, 400
        sets, values = [], []
        for field in ("hp_current", "hp_temp"):
            if field not in payload:
                continue
            try:
                parsed = int(payload[field])
            except (TypeError, ValueError):
                return {"error": "HP must be a whole number."}, 400
            if parsed < 0 or parsed > 9999:
                return {"error": "HP must be between 0 and 9999."}, 400
            sets.append(f"{field} = ?")
            values.append(parsed)
        if "hit_dice_left" in payload:
            try:
                left = int(payload["hit_dice_left"])
            except (TypeError, ValueError):
                return {"error": "Hit Point Dice must be a whole number."}, 400
            pools = char_view(c)["hit_pools"]
            total = sum(p["total"] for p in pools)
            if not 0 <= left <= total:
                return {"error": f"Hit Point Dice left go from 0 to {total}."}, 400
            spent = {p["die"]: p["used"] for p in pools}
            diff = (total - left) - sum(spent.values())
            for p in pools:  # spend, or give back, the biggest dice first
                if diff > 0:
                    take = min(diff, p["total"] - spent[p["die"]])
                    spent[p["die"]] += take
                    diff -= take
                elif diff < 0:
                    give = min(-diff, spent[p["die"]])
                    spent[p["die"]] -= give
                    diff += give
            sets += ["hit_dice_spent = ?", "hit_dice_used = ?"]
            values += [json.dumps({str(k): n for k, n in spent.items() if n}), sum(spent.values())]
        for field in ("death_success", "death_fail"):
            if field in payload:
                count = payload[field]
                if not isinstance(count, int) or isinstance(count, bool) or not 0 <= count <= 3:
                    return {"error": "Death saves go from 0 to 3."}, 400
                sets.append(f"{field} = ?")
                values.append(count)
        if "exhaustion" in payload:
            try:
                level = int(payload["exhaustion"])
            except (TypeError, ValueError):
                return {"error": "Exhaustion must be a whole number."}, 400
            if not 0 <= level <= 6:
                return {"error": "Exhaustion goes from 0 to 6."}, 400
            sets.append("exhaustion = ?")
            values.append(level)
        if sets:
            get_chars().execute(f"UPDATE characters SET {', '.join(sets)} WHERE id = ?", values + [char_id])
            get_chars().commit()
        c = load_character_or_403(char_id)
    pools = char_view(c)["hit_pools"]
    return {
        "id": char_id,
        "name": c["name"],
        "hp_current": c["hp_current"],
        "hp_max": c["hp_max"],
        "hp_temp": c["hp_temp"] or 0,
        "death_success": c["death_success"] or 0,
        "death_fail": c["death_fail"] or 0,
        "exhaustion": min(max(int(c["exhaustion"] or 0), 0), 6),
        "hit_dice_total": sum(p["total"] for p in pools),
        "hit_dice_left": sum(p["left"] for p in pools),
        "hit_pools": pools,
        "ruleset": norm_rules(c["ruleset"]),
    }


# ---- Short and Long Rests (2024 rules, from the rules glossary in reference/dnd5e.sqlite) ----
# Short Rest: spend Hit Point Dice (roll + Con modifier each, at least 1 HP per die);
#   Warlock Pact Magic slots come back; a Wizard may use Arcane Recovery once per Long Rest.
# Long Rest: all HP and all spent Hit Point Dice back, Temporary HP end, all spell slots back,
#   Exhaustion goes down by 1. Either rest needs at least 1 Hit Point to start.
AUTOMATED_FEATURES = {"pact magic", "arcane recovery", "spellcasting"}


def rest_info(c):
    v = char_view(c)
    level = c["level"]
    die = v["hit_die_faces"]
    pools = v["hit_pools"]
    used_hd = sum(p["used"] for p in pools)
    slots = [dict(sl) for sl in v["spell_slots"]]
    pact_keys = [sl["key"] for sl in slots if sl.get("label") == "Pact"]
    pact = bool(pact_keys)
    state = json.loads(c["rest_state"] or "{}")
    hp_max = c["hp_max"]
    hp_cur = c["hp_current"] if c["hp_current"] is not None else hp_max
    short_feats, long_feats = [], []
    for f in v["features"] + v["subclass_features"]:
        name = f["name"]
        desc = f.get("description") or ""
        if name.lower() in AUTOMATED_FEATURES or name in short_feats or name in long_feats:
            continue
        if re.search(r"short\s+(?:or\s+long\s+)?rest", desc, re.I):
            short_feats.append(name)
        elif re.search(r"long\s+rest", desc, re.I):
            long_feats.append(name)
    arcane = None
    wizard = next((b for b in v["class_blocks"] if b["class"].lower() == "wizard"), None)
    if wizard:  # half the Wizard level, rounded up
        arcane = {"budget": (wizard["level"] + 1) // 2, "used": bool(state.get("arcane_recovery_used")), "max_level": 5}
    rules = norm_rules(c["ruleset"])
    # Hit Point Dice a Long Rest gives back: all of them (2024), or up to half the total, at least 1 (2014).
    hd_back = used_hd if rules == "2024" else min(used_hd, max(1, v["hit_dice_total"] // 2))
    return {
        "id": c["id"],
        "name": c["name"],
        "ruleset": rules,
        "long_rest_hit_dice": hd_back,
        "hit_pools": pools,
        "pact_keys": pact_keys,
        "level": level,
        "hp_current": hp_cur,
        "hp_max": hp_max,
        "hp_temp": c["hp_temp"] or 0,
        "hit_die": die,
        "con_mod": mod(c["constitution"]),
        "hit_dice_total": v["hit_dice_total"],
        "hit_dice_used": used_hd,
        "hit_dice_left": v["hit_dice_left"],
        "slots": slots,
        "pact": pact,
        "arcane_recovery": arcane,
        "exhaustion": min(max(int(c["exhaustion"] or 0), 0), 6),
        "heroic_inspiration": bool(c["heroic_inspiration"]),
        "short_features": short_feats,
        "long_features": long_feats,
    }


@app.route("/character/<int:char_id>/rest", methods=["GET", "POST"])
@login_required
def character_rest(char_id):
    c = load_character_or_403(char_id)
    info = rest_info(c)
    if request.method == "GET":
        return info
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return {"error": "Expected a JSON object."}, 400
    kind = payload.get("type")
    if kind not in ("short", "long"):
        return {"error": "Choose a Short Rest or a Long Rest."}, 400
    if info["hp_current"] is not None and info["hp_current"] < 1:
        return {"error": "A character needs at least 1 Hit Point to start a rest."}, 400
    if info["exhaustion"] >= 6:
        return {"error": "A character with 6 levels of Exhaustion is dead and cannot rest."}, 400
    hp_max = info["hp_max"]
    db = get_chars()
    if kind == "long":
        new_ex = max(0, info["exhaustion"] - 1)
        db.execute(
            "UPDATE characters SET hp_current = ?, hp_temp = 0, "
            "spell_slots_used = '{}', exhaustion = ?, rest_state = '{}' WHERE id = ?",
            (hp_max if hp_max is not None else c["hp_current"], new_ex, char_id),
        )
        spent = {p["die"]: p["used"] for p in info["hit_pools"]}
        back = info["long_rest_hit_dice"]
        for p in info["hit_pools"]:  # the biggest dice come back first
            give = min(back, spent[p["die"]])
            spent[p["die"]] -= give
            back -= give
        save_hit_dice(char_id, spent)
        db.commit()
        return {"ok": True, "type": "long", "hp_current": hp_max, "exhaustion": new_ex}

    rolls = payload.get("rolls") or []
    if not isinstance(rolls, list) or len(rolls) > info["hit_dice_left"]:
        return {"error": f"Only {info['hit_dice_left']} Hit Point Dice are left."}, 400
    # Each roll is {"die": 10, "roll": 7}, or just the number for a one-class character.
    pools = {p["die"]: p for p in info["hit_pools"]}
    spent = {d: p["used"] for d, p in pools.items()}
    values = []
    for r in rolls:
        d, val = (r.get("die"), r.get("roll")) if isinstance(r, dict) else (info["hit_die"], r)
        if d not in pools or not isinstance(val, int) or isinstance(val, bool) or not 1 <= val <= d:
            return {"error": f"Each Hit Point Die roll must be between 1 and the die's size (d{d})."}, 400
        if spent[d] >= pools[d]["total"]:
            return {"error": f"No d{d} Hit Point Dice are left."}, 400
        spent[d] += 1
        values.append(val)
    healed = sum(max(1, r + info["con_mod"]) for r in values)
    hp_cur = info["hp_current"]
    new_hp = hp_cur
    if hp_cur is not None:
        new_hp = hp_cur + healed
        if hp_max is not None:
            new_hp = min(hp_max, new_hp)
    used = {k: v for k, v in json.loads(c["spell_slots_used"] or "{}").items()}
    state = json.loads(c["rest_state"] or "{}")
    for key in info["pact_keys"]:  # Pact Magic slots come back on a Short Rest
        used.pop(key, None)
    arcane = payload.get("arcane") or {}
    if arcane:
        ar = info["arcane_recovery"]
        if not ar:
            return {"error": "Only Wizards have Arcane Recovery."}, 400
        if ar["used"]:
            return {"error": "Arcane Recovery was already used since the last Long Rest."}, 400
        if not isinstance(arcane, dict):
            return {"error": "Choose which spell slots to recover."}, 400
        total = 0
        for key, count in arcane.items():
            if not str(key).isdigit() or not isinstance(count, int) or isinstance(count, bool) or count < 0:
                return {"error": "Choose which spell slots to recover."}, 400
            lvl = int(key)
            if lvl < 1 or lvl > ar["max_level"]:
                return {"error": "Arcane Recovery cannot recover slots of 6th level or higher."}, 400
            if count > int(used.get(str(lvl), 0)):
                return {"error": f"Only spent slots can be recovered ({lvl}th level)."}, 400
            total += lvl * count
        if total > ar["budget"]:
            return {"error": f"Arcane Recovery can recover slot levels adding up to {ar['budget']} at most."}, 400
        if total:
            for key, count in arcane.items():
                left = int(used.get(str(int(key)), 0)) - count
                if left > 0:
                    used[str(int(key))] = left
                else:
                    used.pop(str(int(key)), None)
            state["arcane_recovery_used"] = True
    db.execute(
        "UPDATE characters SET hp_current = ?, spell_slots_used = ?, rest_state = ? WHERE id = ?",
        (new_hp, json.dumps(used), json.dumps(state), char_id),
    )
    save_hit_dice(char_id, spent)
    db.commit()
    return {"ok": True, "type": "short", "healed": healed if hp_cur is not None else 0, "hp_current": new_hp,
            "hit_dice_left": info["hit_dice_left"] - len(rolls)}


@app.post("/character/<int:char_id>/spells")
@login_required
def character_spells(char_id):
    """Add or remove prepared/known spells straight from the sheet."""
    c = load_character_or_403(char_id)
    payload = json_body()
    op = payload.get("op")
    try:
        spell_id = int(payload.get("spell_id"))
    except (TypeError, ValueError):
        return {"error": "Choose a spell."}, 400
    ids = [int(x) for x in json.loads(c["spells_selected"] or "[]") if str(x).isdigit()]
    spell = get_dnd().execute("SELECT id, name FROM spells WHERE id = ?", (spell_id,)).fetchone()
    if op == "add":
        if not spell:
            return {"error": "That spell is not in the database."}, 404
        if spell_id in ids:
            return {"error": f"{spell['name']} is already on this sheet."}, 409
        if len(ids) >= 300:
            return {"error": "This sheet already has the maximum number of spells."}, 400
        ids.append(spell_id)
    elif op == "remove":
        if spell_id not in ids:
            return {"error": "That spell is not on this sheet."}, 404
        ids = [i for i in ids if i != spell_id]
    else:
        return {"error": "Unknown operation."}, 400
    get_chars().execute("UPDATE characters SET spells_selected = ? WHERE id = ?", (json.dumps(ids), char_id))
    get_chars().commit()
    return {"ok": True, "name": spell["name"] if spell else "", "count": len(ids)}


@app.post("/character/<int:char_id>/spell-slots")
@login_required
def update_spell_slots(char_id):
    c = load_character_or_403(char_id)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or not isinstance(payload.get("used"), dict):
        return {"error": "Expected a JSON object with a used map."}, 400
    allowed = {slot["key"]: slot["count"] for slot in char_view(c)["spell_slots"]}
    used = {}
    for key, value in payload["used"].items():
        if key not in allowed or not isinstance(value, int) or not 0 <= value <= allowed[key]:
            return {"error": "Invalid spell-slot usage."}, 400
        used[key] = value
    if payload.get("merge"):  # only the slots sent; the others stay as they are
        try:
            now = json.loads(c["spell_slots_used"] or "{}")
        except ValueError:
            now = {}
        used = {**{k: v for k, v in now.items() if k in allowed}, **used}
    get_chars().execute(
        "UPDATE characters SET spell_slots_used = ? WHERE id = ?",
        (json.dumps(used), char_id),
    )
    get_chars().commit()
    return {"used": used}


@app.route("/character/<int:char_id>/edit", methods=["GET", "POST"])
@login_required
def edit(char_id):
    db = get_chars()
    c = load_character_or_403(char_id)
    if request.method == "POST":
        data, ints, save_profs, skill_profs, skill_expertise = form_data()
        sets, values = [], []
        opened = submitted_opened()
        for f in CHAR_FIELDS:
            if f in SHEET_ONLY_FIELDS and f not in request.form:
                continue
            if f in opened and same_value(ints[f] if f in ints else data.get(f, ""), opened[f]):
                continue
            sets.append(f"{f} = ?")
            if f in ints:
                values.append(ints[f])
            elif f == "name":
                values.append(data.get("name") or c["name"])
            else:
                values.append(data.get(f, ""))
        sets += ["save_profs = ?", "skill_profs = ?"]
        values += [save_profs, skill_profs]
        sets += ["skill_expertise = ?"]
        values += [skill_expertise]
        # The editor sends every spell the character has (spells_sent); a form without that
        # (an old page, no JavaScript) leaves the spells as they are rather than emptying them.
        if request.form.get("spells_sent"):
            sets += ["spells_selected = ?"]
            values += [json.dumps(merged_ids(_json_list(c["spells_selected"]), opened.get("spells"), list(dict.fromkeys(selected_spell_ids()))))]
        # Items likewise: only a form that listed them may change them.
        if request.form.get("items_sent"):
            sent = list(dict.fromkeys(selected_item_ids()))
            selected = merged_ids(_json_list(c["items_selected"]), opened.get("items"), sent)
            attuned = merged_ids(_json_list(c["items_attuned"]), opened.get("attuned"), attuned_item_ids(sent))
            room = max(0, 3 - sum(1 for i in load_custom_items(c) if i.get("attuned")))
            sets += ["items_selected = ?", "items_attuned = ?"]
            values += [json.dumps(selected), json.dumps([i for i in attuned if i in selected][:room])]
            if "items_worn" in request.form:
                sets += ["items_worn = ?"]
                values += [submitted_worn(selected, c, opened.get("worn"))]
        user = current_user()
        if user["role"] == "dm":
            owner_id = request.form.get("owner_user_id", "").strip()
            sets += ["owner_user_id = ?"]
            if owner_id.isdigit() and db.execute("SELECT 1 FROM users WHERE id = ?", (int(owner_id),)).fetchone():
                values += [int(owner_id)]
            else:
                values += [c["owner_user_id"]]
        values.append(char_id)
        db.execute(f"UPDATE characters SET {', '.join(sets)} WHERE id = ?", values)
        sync_custom_background(db, char_id, data, c["owner_user_id"])
        db.execute("UPDATE characters SET hit_dice_spent = '{}', hit_dice_used = 0 WHERE id = ? AND level != ?",
                   (char_id, c["level"]))  # a new level: Hit Point Dice start full
        save_overrides(db, char_id)
        save_submitted_auto_text(db, char_id)
        db.commit()
        return redirect(url_for("sheet", char_id=char_id))
    custom_background = (
        get_custom_backgrounds().execute(
            "SELECT * FROM custom_backgrounds WHERE id = ?", (c["custom_background_id"],)
        ).fetchone()
        if c["custom_background_id"] else None
    )
    custom_background_data = dict(custom_background) if custom_background else None
    return render_template(
        "form.html", char=c, opened=opened_values(c), classes=canonical_classes(),
        species=canonical_species(), backgrounds=canonical_backgrounds(),
        alignments=ALIGNMENTS,
        abilities=ABILITIES, skills=SKILLS,
        save_profs=set(json.loads(c["save_profs"] or "[]")),
        skill_profs=set(json.loads(c["skill_profs"] or "[]")),
        skill_expertise=set(json.loads(c["skill_expertise"] or "[]")),
        selected_spells=json.loads(c["spells_selected"] or "[]"),
        chosen_items=chosen_items(_json_list(c["items_selected"])),
        attuned_items=_json_list(c["items_attuned"]),
        worn_items=worn_items(c, [(i, a) for i, _, a in armor_rows(_json_list(c["items_selected"]))]),
        custom_attuned=sum(1 for i in load_custom_items(c) if i.get("attuned")),
        chosen_spells=chosen_spells(_json_list(c["spells_selected"])),
        auto_text=load_auto_text(c),
        custom_background_data=custom_background_data,
        custom_backgrounds=visible_custom_backgrounds(),
        ov_groups=override_groups(char_view(c)),
        main_level=max(1, c["level"] - sum(m["level"] for m in parse_multiclass(c["multiclass"]))),
        multiclass=parse_multiclass(c["multiclass"]), class_meta=class_meta(),
        custom_entries=[public_custom(r) for r in custom_list(for_request=True)],
        users=db.execute("SELECT id, username FROM users ORDER BY username").fetchall(),
    )


@app.route("/character/<int:char_id>/delete", methods=["POST"])
@login_required
def delete(char_id):
    db = get_chars()
    load_character_or_403(char_id)
    db.execute("DELETE FROM characters WHERE id = ?", (char_id,))
    db.commit()
    return redirect(url_for("index"))


# ---------------------------------------------------------------- feats, inventory and custom equipment
# None of these change any number on the sheet: feats and items are recorded and shown, nothing more.

CUSTOM_ITEM_TYPES = ("weapon", "wondrous", "consumable")
CUSTOM_ITEM_TEXT = {
    "name": 120, "rarity": 40, "description": 4000, "damage": 60, "damage_type": 40,
    "attack_bonus": 12, "category": 40, "properties": 200, "range": 60, "weight": 20, "dice": 60,
}
DICE_RE = re.compile(r"^[0-9dDaAkKhHlL+\-\s]*$")


def _json_list(value):
    try:
        out = json.loads(value or "[]")
    except (TypeError, ValueError):
        return []
    return out if isinstance(out, list) else []


def feats_available():
    return get_dnd().execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'feats'").fetchone() is not None


def book_name(abbr):
    """A source's full name from its code."""
    r = get_dnd().execute("SELECT name FROM sources WHERE abbr = ?", (abbr or "",)).fetchone()
    return r["name"] if r and r["name"] else abbr or ""


def feats_for_view(c):
    stored = [f for f in _json_list(c["feats"] if "feats" in c.keys() else "[]") if isinstance(f, dict)]
    ids = [f["feat_id"] for f in stored if isinstance(f.get("feat_id"), int)]
    rows = {}
    if ids and feats_available():
        marks = ",".join("?" for _ in ids)
        rows = {r["id"]: dict(r) for r in get_dnd().execute(
            f"""SELECT id, name, source_abbr, category, prerequisite, ability, description
                FROM feats WHERE id IN ({marks})""", ids)}
    out = []
    for f in stored:
        base = rows.get(f.get("feat_id")) if f.get("feat_id") else None
        out.append({
            "uid": f.get("uid", ""),
            "name": (base or {}).get("name") or f.get("name") or "Feat",
            "source": book_name((base or {}).get("source_abbr", "")),
            "category": (base or {}).get("category", "") if base else "Custom",
            "prerequisite": (base or {}).get("prerequisite", ""),
            "ability": (base or {}).get("ability", ""),
            "description": base["description"] if base else f.get("description", ""),
            "note": f.get("note", ""),
            "custom": not base,
        })
    return out


def load_custom_items(c):
    out = []
    for i in _json_list(c["custom_items"] if "custom_items" in c.keys() else "[]"):
        if isinstance(i, dict) and i.get("type") in CUSTOM_ITEM_TYPES:
            i.setdefault("quantity", 1)
            out.append(i)
    return out


def clean_custom_item(raw, existing=None):
    if not isinstance(raw, dict):
        return None, "Expected an item."
    item = dict(existing or {})
    kind = raw.get("type", item.get("type"))
    if kind not in CUSTOM_ITEM_TYPES:
        return None, "Choose weapon, wondrous item or consumable."
    item["type"] = kind
    for key, limit in CUSTOM_ITEM_TEXT.items():
        if key in raw:
            item[key] = str(raw.get(key) or "").strip()[:limit]
    for key in ("damage", "dice"):
        if item.get(key) and not DICE_RE.match(item[key]):
            return None, "Dice should look like 1d8+2."
    if "quantity" in raw:
        try:
            item["quantity"] = max(0, min(9999, int(raw.get("quantity") or 0)))
        except (TypeError, ValueError):
            return None, "Quantity must be a whole number."
    for key in ("attunement", "attuned"):
        if key in raw:
            item[key] = bool(raw.get(key))
    if not item.get("attunement"):
        item["attuned"] = False
    item.setdefault("quantity", 1)
    if not item.get("name"):
        return None, "Give the item a name."
    return item, None


def _new_uid():
    return os.urandom(6).hex()


@app.post("/character/<int:char_id>/feats")
@login_required
def update_feats(char_id):
    c = load_character_or_403(char_id)
    payload = json_body()
    feats = [f for f in _json_list(c["feats"]) if isinstance(f, dict)]
    op = payload.get("op")
    if op == "add":
        try:
            feat_id = int(payload.get("feat_id"))
        except (TypeError, ValueError):
            return {"error": "Choose a feat."}, 400
        row = get_dnd().execute("SELECT id, name FROM feats WHERE id = ?", (feat_id,)).fetchone() \
            if feats_available() else None
        if not row:
            return {"error": "That feat is not in the database."}, 404
        feats.append({"uid": _new_uid(), "feat_id": row["id"], "name": row["name"]})
    elif op == "add_custom":
        name = str(payload.get("name") or "").strip()[:120]
        if not name:
            return {"error": "Give the feat a name."}, 400
        feats.append({"uid": _new_uid(), "feat_id": None, "name": name,
                      "description": str(payload.get("description") or "").strip()[:4000]})
    elif op == "remove":
        feats = [f for f in feats if f.get("uid") != payload.get("uid")]
    elif op == "note":
        for f in feats:
            if f.get("uid") == payload.get("uid"):
                f["note"] = str(payload.get("note") or "").strip()[:1000]
    else:
        return {"error": "Unknown feat change."}, 400
    get_chars().execute("UPDATE characters SET feats = ? WHERE id = ?", (json.dumps(feats), char_id))
    get_chars().commit()
    return {"ok": True, "count": len(feats)}


@app.post("/character/<int:char_id>/backstory")
@login_required
def update_backstory(char_id):
    """The free-form backstory on the sheet's Backstory tab."""
    load_character_or_403(char_id)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict) or "backstory" not in payload:
        return {"error": "Expected a backstory."}, 400
    text = str(payload.get("backstory") or "").replace("\r\n", "\n")[:50000]
    get_chars().execute("UPDATE characters SET backstory = ? WHERE id = ?", (text, char_id))
    get_chars().commit()
    return {"ok": True}


@app.post("/character/<int:char_id>/auto-text")
@login_required
def update_auto_text(char_id):
    """Change, hide or reset one entry the sheet fills in from the rules."""
    c = load_character_or_403(char_id)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return {"error": "Expected a JSON object."}, 400
    key = str(payload.get("key") or "")
    known = char_view(c)["auto_entries"].get(key)
    if not known:
        return {"error": "That entry is no longer on this sheet. Reload the page."}, 404
    stored = load_auto_text(c)
    entry, err = (None, None) if payload.get("reset") else clean_auto_entry(key, payload, known["orig"])
    if err:
        return {"error": err}, 400
    if entry:
        stored[key] = entry
    else:
        stored.pop(key, None)
    get_chars().execute("UPDATE characters SET auto_text = ? WHERE id = ?", (json.dumps(stored), char_id))
    get_chars().commit()
    return {"ok": True}


@app.post("/character/<int:char_id>/inventory")
@login_required
def update_inventory(char_id):
    load_character_or_403(char_id)
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return {"error": "Expected a JSON object."}, 400
    sets, values = [], []
    if "equipment" in payload:
        sets.append("equipment = ?")
        values.append(str(payload.get("equipment") or "")[:20000])
    for coin in ("cp", "sp", "ep", "gp", "pp"):
        if coin in payload:
            try:
                amount = int(payload.get(coin) or 0)
            except (TypeError, ValueError):
                return {"error": "Coins must be whole numbers."}, 400
            sets.append(f"{coin} = ?")
            values.append(max(0, min(amount, 99_999_999)))
    if sets:
        get_chars().execute(f"UPDATE characters SET {', '.join(sets)} WHERE id = ?", (*values, char_id))
        get_chars().commit()
    return {"ok": True}


@app.post("/character/<int:char_id>/items")
@login_required
def update_items(char_id):
    c = load_character_or_403(char_id)
    payload = json_body()
    selected = [int(x) for x in _json_list(c["items_selected"]) if str(x).isdigit()]
    attuned = [int(x) for x in _json_list(c["items_attuned"]) if str(x).isdigit()]
    infos = [(i, a) for i, _, a in armor_rows(selected)]
    worn = worn_items(c, infos)
    kept = armor_bonuses(c)
    try:
        item_id = int(payload.get("item_id"))
    except (TypeError, ValueError):
        return {"error": "Choose an item."}, 400
    op = payload.get("op")
    if op == "add":
        if not get_dnd().execute("SELECT 1 FROM items WHERE id = ?", (item_id,)).fetchone():
            return {"error": "That item is not in the database."}, 404
        if item_id not in selected:
            selected.append(item_id)
            # Put on at once when nothing is in its place; armor already worn stays on.
            new = [(i, a) for i, _, a in armor_rows([item_id])]
            worn = {**worn, **{k: v for k, v in autocalc.default_worn(infos + new, worn).items() if k == item_id}}
    elif op == "remove":
        selected = [x for x in selected if x != item_id]
        attuned = [x for x in attuned if x != item_id]
        worn.pop(item_id, None)
        kept.pop(item_id, None)
    elif op == "wear":
        slots = {i: a["slot"] for i, a in infos if a and a["slot"]}
        if item_id not in slots:
            return {"error": "That item does not change Armor Class by being worn."}, 400
        if payload.get("on"):
            # One armor and one Shield at a time: putting one on takes the other off.
            worn = {k: v for k, v in worn.items() if k == item_id or slots[item_id] == "other" or slots.get(k) != slots[item_id]}
            worn.setdefault(item_id, kept.get(item_id, 0))
        else:
            worn.pop(item_id, None)
        if "bonus" in payload and item_id in worn:
            try:
                worn[item_id] = kept[item_id] = max(-9, min(9, int(payload.get("bonus") or 0)))
            except (TypeError, ValueError):
                return {"error": "The bonus must be a whole number."}, 400
    elif op == "attune":
        if payload.get("on"):
            custom_attuned = sum(1 for i in load_custom_items(c) if i.get("attuned"))
            if item_id in selected and item_id not in attuned:
                if len(attuned) + custom_attuned >= 3:
                    return {"error": "A character can be attuned to at most three items."}, 400
                attuned.append(item_id)
        else:
            attuned = [x for x in attuned if x != item_id]
    else:
        return {"error": "Unknown item change."}, 400
    get_chars().execute("UPDATE characters SET items_selected = ?, items_attuned = ?, items_worn = ? WHERE id = ?",
                        (json.dumps(selected), json.dumps(attuned), worn_json(worn, kept), char_id))
    get_chars().commit()
    return {"ok": True}


@app.post("/character/<int:char_id>/custom-items")
@login_required
def update_custom_items(char_id):
    c = load_character_or_403(char_id)
    payload = json_body()
    items = load_custom_items(c)
    op = payload.get("op")
    uid = payload.get("uid")
    if op == "add":
        item, err = clean_custom_item(payload.get("item"))
        if err:
            return {"error": err}, 400
        item["uid"] = uid = _new_uid()
        items.append(item)
    elif op == "update":
        idx = next((n for n, i in enumerate(items) if i.get("uid") == uid), None)
        if idx is None:
            return {"error": "That item no longer exists."}, 404
        item, err = clean_custom_item(payload.get("item"), items[idx])
        if err:
            return {"error": err}, 400
        items[idx] = item
    elif op == "remove":
        items = [i for i in items if i.get("uid") != uid]
    else:
        return {"error": "Unknown item change."}, 400
    attuned_db = len([x for x in _json_list(c["items_attuned"]) if str(x).isdigit()])
    if attuned_db + sum(1 for i in items if i.get("attuned")) > 3:
        return {"error": "A character can be attuned to at most three items."}, 400
    get_chars().execute("UPDATE characters SET custom_items = ? WHERE id = ?", (json.dumps(items), char_id))
    get_chars().commit()
    return {"ok": True, "item": next((i for i in items if i.get("uid") == uid), None)}


@app.post("/api/build-info")
@login_required
def api_build_info():
    """For the character editor while it is being filled in: the automatic Armor Class, and the spells and
    slots the chosen classes give. Nothing is saved."""
    p = request.get_json(silent=True)
    if not isinstance(p, dict):
        return {"error": "Expected a JSON object."}, 400
    rules = norm_rules(p.get("ruleset"))
    given = p.get("mods") if isinstance(p.get("mods"), dict) else {}
    mods = {key: autocalc._int(given.get(key)) or 0 for key, _ in ABILITIES}
    classes = [{"class": str(p.get("class_name") or ""), "subclass": str(p.get("subclass_name") or ""),
                "level": max(1, min(20, autocalc._int(p.get("level")) or 1))}] + parse_multiclass(json.dumps(p.get("multiclass") or []))
    casting = []
    for m in classes:
        how = class_casting(class_info(m["class"], rules, for_request=True), m["subclass"], m["level"], rules, mods)
        if how:
            casting.append({"class": m["class"], "level": m["level"], **how})
    items = armor_rows(p.get("items") if isinstance(p.get("items"), list) else [])
    worn = autocalc.clean_worn(p.get("worn"), [(i, a) for i, _, a in items])
    feats = []
    if str(p.get("character") or "").isdigit():
        feats = [f.get("name") for f in _json_list(load_character_or_403(int(p["character"]))["feats"]) if isinstance(f, dict)]
    ac = autocalc.armor_class(
        mods, items, worn, {int(x) for x in p.get("attuned") or [] if str(x).isdigit()},
        [(m["class"], m["subclass"], m["level"]) for m in classes], feats,
        species_trait_texts(str(p.get("species_name") or ""), rules, for_request=True))
    return {"ac": ac, "slots": {str(i): a["slot"] for i, _, a in items if a and a["slot"]},
            "spells": autocalc.spell_plan(casting, multiclass_slots([(k["prog"], k["level"]) for k in casting]))}


@app.get("/api/feats/search")
def api_feats_search():
    q = (request.args.get("q") or "").strip()
    kind = (request.args.get("category") or "").strip()
    first, second = ("PHB", "XPHB") if request.args.get("rules") == "2014" else ("XPHB", "PHB")
    rows = get_dnd().execute(
        f"""SELECT id, name, COALESCE((SELECT src.name FROM sources src WHERE src.abbr = feats.source_abbr), source_abbr) AS source_abbr,
                   category, prerequisite, ability FROM feats
           WHERE name LIKE ? COLLATE NOCASE AND category LIKE ? AND {seen_only()}
           ORDER BY CASE WHEN name LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END, name COLLATE NOCASE,
                    CASE feats.source_abbr WHEN '{first}' THEN 0 WHEN '{second}' THEN 1 WHEN 'HB' THEN -1 ELSE 2 END
           LIMIT 60""",
        (f"%{q}%", f"{kind}%", f"{q}%"),
    ).fetchall() if feats_available() else []
    return {"results": [dict(r) for r in rows]}


@app.get("/api/spells/search")
def api_spells_search():
    """Every spell matching the text; spells on the given class's list come first."""
    q = (request.args.get("q") or "").strip()
    cls = (request.args.get("class") or "").strip()
    if not q:
        return {"results": []}
    order = src_order("s.source_id", "2014" if request.args.get("rules") == "2014" else "2024")
    rows = get_dnd().execute(
        f"""SELECT s.id, s.name, s.level, s.school, s.concentration, s.ritual,
                  COALESCE(src.name, '') AS source_abbr,
                  EXISTS (SELECT 1 FROM spell_classes sc JOIN classes c2 ON c2.id = sc.class_id
                          WHERE sc.spell_id = s.id AND c2.name = ? COLLATE NOCASE) AS on_class
           FROM spells s LEFT JOIN sources src ON src.id = s.source_id
           WHERE s.name LIKE ? COLLATE NOCASE AND {seen_only("s.id")}
           ORDER BY CASE WHEN s.name LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END, on_class DESC,
                    s.name COLLATE NOCASE, {order}
           LIMIT 60""",
        (cls, f"%{q}%", f"{q}%"),
    ).fetchall()
    return {"results": [{**dict(r), "school": SPELL_SCHOOLS.get(r["school"], r["school"] or ""),
                         "on_class": bool(r["on_class"])} for r in rows]}


@app.get("/api/items/search")
def api_items_search():
    q = (request.args.get("q") or "").strip()
    order = src_order("i.source_id", "2014" if request.args.get("rules") == "2014" else "2024")
    rows = get_dnd().execute(
        f"""SELECT i.id, i.name, i.rarity, i.kind, i.requires_attunement, COALESCE(src.name, '') AS source,
                  w.damage, w.damage_type, i.raw_json, i.description, a.armor_class
           FROM items i LEFT JOIN weapons w ON w.item_id = i.id LEFT JOIN armor a ON a.item_id = i.id
           LEFT JOIN sources src ON src.id = i.source_id
           WHERE i.name LIKE ? COLLATE NOCASE AND {seen_only("i.id")}
           ORDER BY CASE WHEN i.name LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END, i.name COLLATE NOCASE,
                    {order}
           LIMIT 60""",
        (f"%{q}%", f"{q}%"),
    ).fetchall()
    return {"results": [item_for_picker(r) for r in rows]}


@app.route("/subclasses/<class_name>")
def subclasses(class_name):
    rules = req_rules()
    names = class_names(class_name)
    rows = get_dnd().execute(
        f"""SELECT s.name, s.short_name, s.description, s.source_id
           FROM subclasses s
           JOIN classes c ON c.id = s.class_id
           WHERE c.name COLLATE NOCASE IN ({",".join("?" for _ in names)})
           ORDER BY {src_order('s.source_id', rules)}, s.name""",
        names,
    ).fetchall()
    sources = {}
    for r in rows:
        sources.setdefault(r["name"].lower(), set()).add(r["source_id"])
    seen, out = set(), []
    for r in rows:
        key = r["name"].lower()
        if key not in seen:
            seen.add(key)
            out.append({
                "name": r["name"],
                "short_name": r["short_name"],
                "description": r["description"],
                "rules": edition_of(sources[key]),
            })
    for cu in custom_list(for_request=True):
        if cu["kind"] == "subclass" and (cu["parent"] or "").casefold() == class_name.casefold() \
                and cu["name"].lower() not in seen:
            seen.add(cu["name"].lower())
            out.append({"name": cu["name"], "short_name": cu["name"], "description": cu["data"].get("description", ""),
                        "rules": "both", "custom": True, "id": cu["id"]})
    out.sort(key=lambda r: r["name"].lower())
    cls = class_row(class_name, rules)
    if not cls:
        info = class_info(class_name, rules, for_request=True)
        if info:
            prog = {"full": "Full caster", "artificer": "Half caster", "1/3": "Third caster", "pact": "Pact Magic"}.get(info["prog"] or "")
            return {"class": info["name"], "found": True, "custom": True, "count": len(out),
                    "hit_die": f"1d{info['hit_die']}",
                    "spellcasting_ability": info["spell_key"][:3].upper() if info["spell_key"] else None,
                    "caster_progression": prog, "saving_throws": info["saves"], "subclasses": out,
                    "description": info["description"]}
    facts = class_facts(cls) if cls else None
    die = facts["hit_die"] if facts else None
    return {
        "class": cls["name"] if cls else class_name,
        "found": bool(out),
        "count": len(out),
        "hit_die": f"1d{die}" if die else None,
        "spellcasting_ability": (cls["spellcasting_ability"].upper() if cls and cls["spellcasting_ability"] else None),
        "caster_progression": cls["caster_progression"] if cls else None,
        "saving_throws": facts["saves"] if facts else [],
        "subclasses": out,
    }


@app.route("/api/species/<path:species_name>")
def api_species(species_name):
    sp = species_row_by_name(species_name, req_rules())
    if not sp or not may_see("species", sp["id"]):
        cs = find_custom("species", species_name, for_request=True)
        if not cs:
            return {"found": False, "species": species_name}
        d = cs["data"]
        return {"found": True, "custom": True, "species": cs["name"], "size": d.get("size") or "Medium",
                "speed_text": f"{int(d.get('speed') or 30)} ft.", "ability_bonuses_raw": d.get("ability") or "",
                "bonuses": {}, "choose_notes": [], "description": d.get("description") or "",
                "traits": [{"name": t.get("name", ""), "description": t.get("description", "")} for t in d.get("traits") or []],
                "spells": []}
    bonuses, choose_notes = parse_ability_bonuses(sp["ability_bonuses"])
    traits = get_dnd().execute(
        "SELECT name, description FROM species_traits WHERE species_id = ? ORDER BY id",
        (sp["id"],),
    ).fetchall()
    return {
        "found": True,
        "species": sp["name"],
        "size": sp["size"],
        "speed_text": species_speed_text(sp),
        "ability_bonuses_raw": sp["ability_bonuses"] or "",
        "bonuses": bonuses,
        "choose_notes": choose_notes,
        "traits": [{"name": t["name"], "description": t["description"]} for t in traits],
        "spells": [
            {
                "spell_name": s["spell_name"],
                "gain_level": s["gain_level"],
                "note": s["note"],
                "spell_level": s["spell_level"],
                "school": s["school"],
                "in_db": s["spell_id"] is not None,
            }
            for s in species_spells(sp["id"])
        ],
    }


@app.route("/api/background/<background_name>")
def api_background(background_name):
    b = background_row(background_name, req_rules())
    if not b or not may_see("backgrounds", b["id"]):
        return {"found": False, "background": background_name}
    skills = [s.strip() for s in (b["skills"] or "").split(",") if s.strip()]
    return {
        "found": True,
        "background": b["name"],
        "skills": skills,
        "skill_names": [s for s in skills if any(s.lower() == k.lower() for k, _ in SKILLS)],
        "tools": b["tools"] or "",
        "languages": b["languages"] or "",
        "ability_desc": b["ability_desc"] or "",
        "feat": b["feat"] or "",
        "equipment": b["equipment"] or "",
        "feature_name": b["feature_name"] or "",
        "description": b["description"] or "",
    }


@app.route("/api/class_features/<class_name>")
def api_class_features(class_name):
    """All features (class + subclass) grouped by level; client filters by level/subclass.
    Class features come from the ruleset's class; each subclass's from the copy the sheet uses."""
    rules = req_rules()
    cls = class_row(class_name, rules)
    homebrew_subs = [cu for cu in custom_list(for_request=True)
                     if cu["kind"] == "subclass" and (cu["parent"] or "").casefold() == class_name.casefold()]
    custom_sub_feats = [{"level": f.get("level", 1), "name": f.get("name", ""), "description": f.get("description", ""),
                         "subclass": cu["name"]} for cu in homebrew_subs for f in cu["data"].get("features") or []]
    if not cls:
        info = class_info(class_name, rules, for_request=True)
        if not info:
            return {"found": False, "class": class_name}
        feats = [{"level": f.get("level", 1), "name": f.get("name", ""), "description": f.get("description", ""), "subclass": None}
                 for f in info["features"]]
        return {"found": True, "class": info["name"], "features": sorted(feats + custom_sub_feats, key=lambda f: f["level"])}
    names = class_names(class_name)
    subs = get_dnd().execute(
        f"""SELECT s.id, s.name FROM subclasses s JOIN classes c ON c.id = s.class_id
           WHERE c.name COLLATE NOCASE IN ({",".join("?" for _ in names)})
             AND EXISTS (SELECT 1 FROM class_features f WHERE f.subclass_id = s.id)
           ORDER BY {src_order('s.source_id', rules)}, {src_order('c.source_id', rules)}""",
        names,
    ).fetchall()
    sub_ids = {}
    for r in subs:
        sub_ids.setdefault(r["name"].lower(), r["id"])
    marks = ",".join("?" for _ in sub_ids) or "NULL"
    rows = get_dnd().execute(
        f"""SELECT f.name, f.level, f.description, f.subclass_id, sc.name AS subclass_name
           FROM class_features f
           LEFT JOIN subclasses sc ON sc.id = f.subclass_id
           WHERE (f.class_id = ? AND f.subclass_id IS NULL) OR f.subclass_id IN ({marks})
           ORDER BY f.level, f.name""",
        (cls["id"], *sub_ids.values()),
    ).fetchall()
    by_sub, out = {}, []
    for r in rows:
        sub = r["subclass_name"] or ""
        key = (r["level"], r["name"].lower(), r["description"] or "", sub)
        seen = by_sub.setdefault(sub, set())
        if key in seen:
            continue
        seen.add(key)
        out.append({
            "level": r["level"],
            "name": r["name"],
            "description": r["description"],
            "subclass": sub or None,
        })
    out += custom_sub_feats
    out.sort(key=lambda f: f["level"])
    return {"found": True, "class": cls["name"], "features": out}


SOURCE_RANK = {"PHB": 0, "XPHB": 1}


@app.route("/spells_for/<class_name>")
def spells_for(class_name):
    rules = req_rules()
    cls = class_row(class_name, rules)
    sub_casting = class_casting(class_info(class_name, rules, for_request=True), request.args.get("subclass") or "",
                                request.args.get("level", type=int) or 1, rules, {}) if cls and not cls["spellcasting_ability"] else None
    if sub_casting:  # an Eldritch Knight or Arcane Trickster
        cls = {"name": cls["name"], "caster_progression": sub_casting["prog"]}
        class_name = sub_casting["spell_list"]
    if not cls:  # a homebrew class casts from the list it names
        info = class_info(class_name, rules, for_request=True)
        if info and info["spell_list"] and info["prog"]:
            cls = {"name": info["name"], "caster_progression": info["prog"]}
            class_name = info["spell_list"]
    rows = get_dnd().execute(
        f"""SELECT s.id, s.name, s.level, s.school, s.casting_time, s.range,
                  s.components, s.duration, s.concentration, s.ritual, s.description,
                  COALESCE(src.name, '') AS source_abbr,
                  {src_order('s.source_id', rules)} AS src_rank
           FROM spells s
           JOIN spell_classes sc ON sc.spell_id = s.id
           JOIN classes c ON c.id = sc.class_id
           LEFT JOIN sources src ON src.id = s.source_id
           WHERE c.name = ? COLLATE NOCASE AND {seen_only("s.id")}
           ORDER BY s.level, s.name, src_rank""",
        (class_name,),
    ).fetchall()
    # One copy of each spell: the ruleset's, unless the character already has the other copy
    # (?picked=ids), which is then the one listed, so the editor shows it ticked.
    picked = {int(x) for x in (request.args.get("picked") or "").split(",") if x.strip().isdigit()}
    seen, spells = {}, []
    for r in rows:
        key = (r["name"].lower(), r["level"])
        d = dict(r)
        d.pop("src_rank", None)
        if key in seen:
            if r["id"] in picked and spells[seen[key]]["id"] not in picked:
                spells[seen[key]] = d
            continue
        seen[key] = len(spells)
        spells.append(d)
    level = request.args.get("level", type=int)
    max_lvl = None
    if cls is not None and level:
        max_lvl = max_spell_level(cls["caster_progression"], level)
        for d in spells:
            d["castable"] = True if max_lvl is None else d["level"] <= max_lvl
    return {
        "found": bool(spells),
        "class": cls["name"] if cls else class_name,
        "count": len(spells),
        "max_spell_level": max_lvl,
        "spells": spells,
    }


# ---------------------------------------------------------------------------
# Oracle of Ruin JSON API
# ---------------------------------------------------------------------------

def character_summary(row):
    keys = row.keys()
    return {
        "id": row["id"],
        "name": row["name"],
        "class_name": row["class_name"],
        "subclass_name": row["subclass_name"] or "",
        "level": row["level"],
        "species_name": row["species_name"] or "",
        "armor_class": row["armor_class"] if row["armor_class"] is not None else automatic_ac(row)["total"],
        "hp_current": row["hp_current"],
        "hp_max": row["hp_max"],
        "owner": row["owner_username"] if "owner_username" in keys else "",
        "ruleset": norm_rules(row["ruleset"]) if "ruleset" in keys else "2024",
        "class_label": class_label_of(row),
    }


def class_label_of(row):
    mc = parse_multiclass(row["multiclass"]) if "multiclass" in row.keys() else []
    if not mc:
        return row["class_name"] + (f" ({row['subclass_name']})" if row["subclass_name"] else "")
    main = max(1, row["level"] - sum(m["level"] for m in mc))
    return " / ".join([f"{row['class_name']} {main}"] + [f"{m['class']} {m['level']}" for m in mc])


def _txt(v, n):
    return str(v or "").strip()[:n]


def clean_custom_data(kind, raw):
    raw = raw if isinstance(raw, dict) else {}
    labels = [lbl for _, lbl in ABILITIES]
    def features(items, limit=80):
        out = []
        for f in (items if isinstance(items, list) else [])[:limit]:
            if not isinstance(f, dict) or not _txt(f.get("name"), 80):
                continue
            try:
                lvl = max(1, min(20, int(f.get("level") or 1)))
            except (TypeError, ValueError):
                lvl = 1
            out.append({"level": lvl, "name": _txt(f.get("name"), 80), "description": _txt(f.get("description"), 6000)})
        return sorted(out, key=lambda f: f["level"])
    if kind == "class":
        try:
            hd = int(raw.get("hit_die") or 8)
        except (TypeError, ValueError):
            hd = 8
        spell_lists = {r["name"] for r in canonical_classes() if r["spellcasting_ability"]}
        return {
            "hit_die": hd if hd in (6, 8, 10, 12) else 8,
            "primary": [a for a in (raw.get("primary") or []) if a in labels][:2],
            "saves": [a for a in (raw.get("saves") or []) if a in labels][:2],
            "spell_ability": raw.get("spell_ability") if raw.get("spell_ability") in ("int", "wis", "cha") else "",
            "progression": raw.get("progression") if raw.get("progression") in CUSTOM_PROGRESSION else "",
            "spell_list": raw.get("spell_list") if raw.get("spell_list") in spell_lists else "",
            "mc_profs": _txt(raw.get("mc_profs"), 300),
            "description": _txt(raw.get("description"), 6000),
            "features": features(raw.get("features")),
        }
    if kind == "subclass":
        return {"description": _txt(raw.get("description"), 6000), "features": features(raw.get("features"))}
    try:
        speed = max(0, min(120, int(raw.get("speed") or 30)))
    except (TypeError, ValueError):
        speed = 30
    return {
        "size": raw.get("size") if raw.get("size") in ("Tiny", "Small", "Medium", "Large", "Small or Medium") else "Medium",
        "speed": speed,
        "ability": _txt(raw.get("ability"), 200),
        "description": _txt(raw.get("description"), 6000),
        "traits": [{"name": t["name"], "description": t["description"]} for t in features(
            [{**t, "level": 1} for t in (raw.get("traits") or []) if isinstance(t, dict)], 40)],
    }


@app.get("/api/custom")
@login_required
def api_custom_list():
    user = current_user()
    return {"entries": [public_custom(r, user) for r in custom_list(for_request=True)]}


@app.post("/api/custom")
@login_required
def api_custom_save():
    """Create or change a homebrew class, subclass or species (character editor)."""
    user = current_user()
    p = json_body()
    kind = p.get("kind")
    if kind not in CUSTOM_KINDS:
        return {"error": "Choose a class, subclass or species."}, 400
    name = _txt(p.get("name"), 60)
    if not name:
        return {"error": "Give it a name."}, 400
    parent = _txt(p.get("parent"), 60) if kind == "subclass" else ""
    if kind == "subclass":
        if not parent:
            return {"error": "Choose the class this subclass belongs to."}, 400
        parent_info = class_info(parent, "2024", for_request=True)
        if not parent_info:
            return {"error": f"There is no class called {parent}."}, 400
        parent = parent_info["name"]
        if not parent_info["custom"] and (subclass_row(parent, name, "2024") or subclass_row(parent, name, "2014")):
            return {"error": f"{parent} already has a subclass called {name}."}, 400
    if kind == "class" and (class_row(name, "2024") or class_row(name, "2014")):
        return {"error": f"There is already a class called {name} in the rules."}, 400
    if kind == "species" and (species_row_by_name(name, "2024") or species_row_by_name(name, "2014")):
        return {"error": f"There is already a species called {name} in the rules."}, 400
    data = clean_custom_data(kind, p.get("data"))
    db = get_custom_content()
    cid = p.get("id")
    row = db.execute("SELECT * FROM custom_content WHERE id = ?", (int(cid),)).fetchone() if str(cid or "").isdigit() else None
    if cid and not row:
        return {"error": "That homebrew entry no longer exists."}, 404
    if row and not (user["role"] == "dm" or row["owner_user_id"] in (None, user["id"])):
        return {"error": "Only whoever made it, or the DM, can change it."}, 403
    clash = [r for r in custom_list(for_request=True) if r["kind"] == kind and r["name"].casefold() == name.casefold()
             and (r["parent"] or "").casefold() == parent.casefold() and (not row or r["id"] != row["id"])]
    if clash:
        return {"error": f"You already have a homebrew {kind} called {name}."}, 400
    if row:
        db.execute("UPDATE custom_content SET name = ?, parent = ?, data = ?, updated_at = datetime('now') WHERE id = ?",
                   (name, parent, json.dumps(data), row["id"]))
        new_id = row["id"]
    else:
        new_id = db.execute("INSERT INTO custom_content (kind, owner_user_id, name, parent, data) VALUES (?, ?, ?, ?, ?)",
                            (kind, user["id"], name, parent, json.dumps(data))).lastrowid
    db.commit()
    g.pop("custom_cache", None)
    saved = next((r for r in custom_list(for_request=True) if r["id"] == new_id), None)
    return public_custom(saved, user) if saved else ({"error": "Saved, but it could not be read back."}, 500)


@app.delete("/api/custom/<int:entry_id>")
@login_required
def api_custom_delete(entry_id):
    user = current_user()
    db = get_custom_content()
    row = db.execute("SELECT * FROM custom_content WHERE id = ?", (entry_id,)).fetchone()
    if not row:
        return {"ok": True}
    if not (user["role"] == "dm" or row["owner_user_id"] in (None, user["id"])):
        return {"error": "Only whoever made it, or the DM, can delete it."}, 403
    db.execute("DELETE FROM custom_content WHERE id = ?", (entry_id,))
    db.commit()
    g.pop("custom_cache", None)
    return {"ok": True}


@app.get("/api/characters")
@login_required
def api_characters():
    """Characters in the current campaign. Players get their own; the DM gets all (or ?mine=1)."""
    user = current_user()
    params = [current_campaign()]
    sql = """SELECT c.*, u.username AS owner_username FROM characters c
             LEFT JOIN users u ON u.id = c.owner_user_id
             WHERE COALESCE(c.campaign_id, '') = ?"""
    if user["role"] != "dm" or request.args.get("mine") == "1":
        sql += " AND c.owner_user_id = ?"
        params.append(user["id"])
    sql += " ORDER BY c.name COLLATE NOCASE"
    rows = get_chars().execute(sql, params).fetchall()
    return {"characters": [character_summary(r) for r in rows]}


@app.get("/api/characters/<int:char_id>")
@login_required
def api_character(char_id):
    c = load_character_or_403(char_id)
    v = char_view(c)
    return {
        "character": character_summary(c),
        "mods": v["mods"],
        "saves": v["saves"],
        "skills": {k: info["mod"] for k, info in v["skills"].items()},
        "initiative": v["initiative"],
        "spell_atk": v["spell_atk"],
        "spell_dc": v["spell_dc"],
    }


def spell_effects(where, params):
    """Battle-map effects of the spells a query picks, one copy of each name."""
    out = {}
    for r in get_dnd().execute(
            f"SELECT name, level, school, description, raw_json FROM spells WHERE {where} ORDER BY level, name, source_id DESC", params):
        if r["name"].lower() not in out:
            out[r["name"].lower()] = {
                **effects.spell_effect(r["name"], SPELL_SCHOOLS.get(r["school"], r["school"] or ""), r["description"], _raw(r)),
                "group": "Spells", "level": r["level"]}
    return list(out.values())


@app.get("/character/<int:char_id>/effects")
@login_required
def character_effects(char_id):
    """The spells and weapons a character can show on the battle map."""
    c = load_character_or_403(char_id)
    out = []
    for item in chosen_items(_json_list(c["items_selected"])):
        if item["damage_type"]:
            w = get_dnd().execute("SELECT range, properties FROM weapons WHERE item_id = ?", (item["id"],)).fetchone()
            out += effects.weapon_effects(item["name"], item["damage_type"], w["range"], _json_list(w["properties"]))
    out += effects.weapon_effects("Unarmed Strike", "bludgeoning", None, [])
    ids = [s["id"] for s in char_view(c)["known_spells"]]
    spells = spell_effects(f"id IN ({','.join('?' for _ in ids)})", ids) if ids else []
    return {"effects": [{**e, "group": "Attacks"} for e in out] + spells}


@app.get("/api/effects/monster/<int:monster_id>")
@dm_required
def monster_effects(monster_id):
    """The attacks and spells of a monster, for the battle map (DM only)."""
    db = get_dnd()
    m = db.execute("SELECT * FROM bestiary WHERE id = ?", (monster_id,)).fetchone()
    if not m:
        abort(404)
    out = {}
    for a in db.execute("SELECT name, description FROM bestiary_abilities WHERE monster_id = ? AND kind IN "
                        "('Action', 'Bonus Action', 'Reaction', 'Legendary Action', 'Mythic Action') ORDER BY id", (monster_id,)):
        for e in effects.attack_effects(a["name"], a["description"]):
            out.setdefault(e["name"].lower(), {**e, "group": "Attacks"})
    names = effects.spells_named(_raw(m))
    spells = spell_effects(f"LOWER(name) IN ({','.join('?' for _ in names)})", names) if names else []
    return {"effects": list(out.values()) + spells}


@app.delete("/api/characters/<int:char_id>")
@login_required
def api_delete_character(char_id):
    load_character_or_403(char_id)
    db = get_chars()
    db.execute("DELETE FROM characters WHERE id = ?", (char_id,))
    db.commit()
    return {"ok": True}


@app.delete("/api/internal/campaign")
def api_internal_campaign():
    """Called only by the Oracle server when a campaign is deleted: returns the campaign's
    characters in full (for the backup), then moves them to another campaign or deletes them."""
    if request.headers.get("X-Oracle-Internal") != "1":
        abort(403)
    campaign_id = (request.args.get("campaign_id") or "").strip()
    move_to = (request.args.get("move_to") or "").strip()
    if not campaign_id:
        abort(400)
    db = get_chars()
    rows = [dict(r) for r in db.execute("SELECT * FROM characters WHERE COALESCE(campaign_id, '') = ?", (campaign_id,))]
    if move_to:
        db.execute("UPDATE characters SET campaign_id = ? WHERE COALESCE(campaign_id, '') = ?", (move_to, campaign_id))
    else:
        db.execute("DELETE FROM characters WHERE COALESCE(campaign_id, '') = ?", (campaign_id,))
    db.commit()
    return {"ok": True, "characters": rows, "moved": bool(move_to)}


@app.delete("/api/internal/users")
def api_internal_remove_user():
    """Called only by the Oracle server when a player is removed.

    The /cs proxy strips every incoming X-Oracle-* header, so browsers cannot send
    X-Oracle-Internal themselves.
    """
    if request.headers.get("X-Oracle-Internal") != "1":
        abort(403)
    username = (request.args.get("username") or "").strip()
    delete_chars = request.args.get("characters") == "delete"
    if not username:
        abort(400)
    db = get_chars()
    row = db.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
    if not row:
        return {"ok": True, "deleted_characters": [], "kept_characters": 0}
    user_id = row["id"]
    owned = [r["id"] for r in db.execute("SELECT id FROM characters WHERE owner_user_id = ?", (user_id,))]
    if delete_chars:
        db.execute("DELETE FROM characters WHERE owner_user_id = ?", (user_id,))
    else:
        db.execute("UPDATE characters SET owner_user_id = NULL WHERE owner_user_id = ?", (user_id,))
    db.execute("DELETE FROM users WHERE id = ?", (user_id,))
    db.commit()
    # Custom backgrounds are reusable templates: drop the ones nothing uses any more,
    # and leave the rest unowned so a future user with a recycled id can't inherit them.
    bg = get_custom_backgrounds()
    used = {r[0] for r in db.execute("SELECT DISTINCT custom_background_id FROM characters WHERE custom_background_id IS NOT NULL")}
    for b in bg.execute("SELECT id FROM custom_backgrounds WHERE owner_user_id = ?", (user_id,)).fetchall():
        if b["id"] in used:
            bg.execute("UPDATE custom_backgrounds SET owner_user_id = NULL WHERE id = ?", (b["id"],))
        else:
            bg.execute("DELETE FROM custom_backgrounds WHERE id = ?", (b["id"],))
    bg.commit()
    return {
        "ok": True,
        "deleted_characters": owned if delete_chars else [],
        "kept_characters": 0 if delete_chars else len(owned),
    }


TAG_RE = re.compile(r"\{@\w+\s+([^}|]*)(?:\|[^}]*)?\}")


def strip_tags(text):
    if text is None:
        return ""
    text = str(text)
    for _ in range(3):
        text = TAG_RE.sub(lambda m: m.group(1), text)
    return text


SPELL_SCHOOLS = {"A": "Abjuration", "C": "Conjuration", "D": "Divination", "E": "Enchantment",
                 "V": "Evocation", "I": "Illusion", "N": "Necromancy", "T": "Transmutation"}

COMPENDIUM = {
    "spells": ("spells", "name", "level || '|' || COALESCE(school, '')"),
    "monsters": ("bestiary", "name", "COALESCE(challenge_rating, '') || '|' || COALESCE(type, '')"),
    "items": ("items", "name", "COALESCE(rarity, '') || '|' || COALESCE(kind, '')"),
    "rules": ("rules_glossary", "term", "COALESCE(category, '')"),
    "species": ("species", "name", "COALESCE(size, '')"),
    "backgrounds": ("backgrounds", "name", "''"),
    "feats": ("feats", "name", "COALESCE(category, '') || '|' || COALESCE(source_abbr, '')"),
}
# The smaller sections, all in one table.
EXTRA_CATS = list(store.EXTRA_CATS)


def _has_col(table, col):
    cache = g.setdefault("_cols", {})
    if table not in cache:
        cache[table] = {r[1] for r in get_dnd().execute(f"PRAGMA table_info({table})")}
    return col in cache[table]


def source_name(source_id):
    if not source_id:
        return ""
    r = get_dnd().execute("SELECT abbr, name FROM sources WHERE id = ?", (source_id,)).fetchone()
    if not r:
        return ""
    return r["name"] if r["name"] and r["name"] != r["abbr"] else r["abbr"]


def spell_level_text(level, school):
    level = level or 0
    school = SPELL_SCHOOLS.get(school, school or "")
    return f"{'Cantrip' if level == 0 else 'Level ' + str(level)} {school}".strip()


def compendium_subtitle(cat, meta):
    parts = (meta or "").split("|")
    if cat == "spells":
        lvl = int(parts[0]) if parts and parts[0].isdigit() else 0
        return spell_level_text(lvl, parts[1] if len(parts) > 1 else "")
    if cat == "monsters":
        cr = parts[0] if parts and parts[0] not in ("", "None") else ""
        kind = parts[1] if len(parts) > 1 else ""
        return " ".join(x for x in (f"CR {cr}" if cr else "", kind) if x)
    if cat == "items":
        rarity = parts[0] if parts and parts[0] not in ("none", "") else ""
        kind = parts[1] if len(parts) > 1 else ""
        return " ".join(x for x in (rarity.title(), kind) if x)
    if cat == "feats":
        kind = parts[0] if parts and parts[0] else ""
        src = book_name(parts[1]) if len(parts) > 1 else ""
        return ", ".join(x for x in (f"{kind} Feat" if kind else "Feat", src) if x)
    return parts[0] if parts else ""


@app.get("/api/compendium/search")
def api_compendium_search():
    q = (request.args.get("q") or "").strip()
    known = list(COMPENDIUM) + EXTRA_CATS
    cats = [c for c in (request.args.get("cat") or "").split(",") if c in known] or known
    if "feats" in cats and not feats_available():
        cats.remove("feats")
    try:
        limit = max(1, min(int(request.args.get("limit", 60)), 150))
    except ValueError:
        limit = 60
    try:
        offset = max(0, min(int(request.args.get("offset", 0)), 20000))
    except ValueError:
        offset = 0
    out = []
    own_only = request.args.get("cat") == "own"
    db = get_dnd()
    for cat in cats:
        if cat in COMPENDIUM:
            table, name_col, meta = COMPENDIUM[cat]
            where, args = "", ()
        else:
            table, name_col, meta = "compendium_extra", "name", "COALESCE(subtitle, '')"
            where, args = "AND cat = ?", (cat,)
        if own_only:
            where += f" AND source_id = {store.HOMEBREW}"
        rows = db.execute(
            f"""SELECT id, {name_col} AS name, {meta} AS meta, source_id FROM {table}
                WHERE {name_col} LIKE ? COLLATE NOCASE AND {seen_only()} {where}
                ORDER BY CASE WHEN {name_col} LIKE ? COLLATE NOCASE THEN 0 ELSE 1 END,
                         {name_col} COLLATE NOCASE,
                         {src_order()}
                LIMIT ?""",
            (f"%{q}%", *args, f"{q}%", (offset + limit) * 2 + 1),
        ).fetchall()
        seen = set()
        for r in rows:
            own = r["source_id"] == store.HOMEBREW
            key = ("own|" if own else "") + (r["name"] or "").lower() + ("|" + (r["meta"] or "") if cat in ("feats", "rules") else "")
            if key in seen:
                continue
            seen.add(key)
            out.append({"cat": cat, "id": r["id"], "name": r["name"],
                        "subtitle": compendium_subtitle(cat, r["meta"]),
                        **({"own": True, "hidden": (cat, r["id"]) in HB.hidden} if own else {})})
    ql = q.lower()
    out.sort(key=lambda r: (0 if r["name"].lower().startswith(ql) else 1, r["name"].lower()))
    return {"results": out[offset:offset + limit], "more": len(out) > offset + limit}


def _fields(*pairs):
    return [{"label": k, "value": strip_tags(v)} for k, v in pairs if v not in (None, "", 0)]


def _raw(r):
    try:
        return json.loads(r["raw_json"]) if "raw_json" in r.keys() and r["raw_json"] else None
    except ValueError:
        return None


AUDIO_DIR = os.path.join(os.path.dirname(DND_DB), "audio")


def _audio(raw):
    clip = (raw or {}).get("soundClip") or {}
    path = clip.get("path") if clip.get("type") == "internal" else None
    if path and os.path.exists(os.path.join(AUDIO_DIR, *path.split("/"))):
        return f"api/compendium/audio/{path}"
    return None


@app.get("/api/compendium/audio/<path:path>")
def api_compendium_audio(path):
    from flask import send_from_directory
    if ".." in path or not path.endswith((".opus", ".mp3", ".ogg")):
        abort(404)
    return send_from_directory(AUDIO_DIR, path, max_age=86400)


# ---- the DM's own entries ----


@app.get("/api/homebrew/<cat>/<int:item_id>")
@dm_required
def api_homebrew_source(cat, item_id):
    """An entry as it can be edited: one of the DM's own, or any other to copy."""
    r = get_dnd().execute("SELECT entry FROM pack_entries WHERE kind = ? AND entry_id = ?", (cat, item_id)).fetchone()
    if not r:
        abort(404)
    return {"entry": json.loads(r["entry"]), "own": item_id in HB.by_id, "hidden": (cat, item_id) in HB.hidden}


@app.get("/api/homebrew/choices")
@dm_required
def api_homebrew_choices():
    """What the entry forms offer: the classes a spell can be on the list of."""
    return {"classes": [c["name"] for c in canonical_classes()], "skills": [n for n, _ in SKILLS]}


@app.post("/api/homebrew/<cat>")
@app.put("/api/homebrew/<cat>/<int:item_id>")
@dm_required
def api_homebrew_save(cat, item_id=None):
    body = json_body()
    try:
        e = HB.save(cat, body.get("entry"), body.get("hidden"), item_id)
    except Problem as exc:
        return {"error": str(exc)}, 400
    return {"ok": True, "cat": cat, "id": e["id"]}


@app.delete("/api/homebrew/<cat>/<int:item_id>")
@dm_required
def api_homebrew_delete(cat, item_id):
    try:
        HB.remove(item_id)
    except Problem as exc:
        return {"error": str(exc)}, 404
    return {"ok": True}


@app.get("/api/compendium/<cat>/<int:item_id>")
def api_compendium_entry(cat, item_id):
    if not may_see(cat, item_id):
        abort(404)
    out = compendium_entry(cat, item_id)
    source = {f["label"]: f["value"] for f in out["fields"]}.get("Source") or ""
    if source.startswith("SRD "):  # the licence asks for this credit
        out["credit"] = f"System Reference Document {source.split()[1]}, Wizards of the Coast LLC, CC BY 4.0"
    out["own"] = item_id in HB.by_id
    out["hidden"] = (cat, item_id) in HB.hidden
    return out


def compendium_entry(cat, item_id):
    db = get_dnd()
    if cat == "spells":
        r = db.execute("SELECT * FROM spells WHERE id = ?", (item_id,)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r)
        classes = [x["name"] for x in db.execute(
            """SELECT DISTINCT c.name FROM spell_classes sc JOIN classes c ON c.id = sc.class_id
               WHERE sc.spell_id = ? ORDER BY c.name""", (item_id,))]
        return {
            "name": r["name"],
            "subtitle": spell_level_text(r["level"], r["school"]),
            "fields": _fields(("Casting Time", r["casting_time"]), ("Range", r["range"]),
                              ("Components", r["components"]), ("Duration", r["duration"]),
                              ("Concentration", "Yes" if r["concentration"] else ""),
                              ("Ritual", "Yes" if r["ritual"] else ""),
                              ("Classes", ", ".join(classes)), ("Source", source_name(r["source_id"]))),
            "body": rt.description(raw.get("entries"), raw.get("entriesHigherLevel"), rich=True) if raw else strip_tags(r["description"]),
        }
    if cat == "monsters":
        r = db.execute("SELECT * FROM bestiary WHERE id = ?", (item_id,)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r)
        stats = {k: r[c] for k, c in (("STR", "str"), ("DEX", "dex"), ("CON", "con"),
                                      ("INT", "inte"), ("WIS", "wis"), ("CHA", "cha"))}
        subtitle = " ".join(x for x in (
            r["size"], r["type"], f"({r['subtype']})" if r["subtype"] else "") if x)
        if r["alignment"]:
            subtitle += f", {r['alignment']}"
        ac_text = strip_tags(r["armor_class"])
        if raw:
            sections = [{"kind": k, "name": n, "body": b} for k, n, b in
                        rt.monster_sections(raw, rich=True)]
            extra = rt.monster_extra_fields(raw, rich=False)
        else:
            sections = [{"kind": a["kind"], "name": a["name"], "body": strip_tags(a["description"])}
                        for a in db.execute("SELECT kind, name, description FROM bestiary_abilities WHERE monster_id = ? ORDER BY id", (item_id,))]
            extra = []
        lore = None
        if db.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bestiary_lore'").fetchone():
            lr = db.execute("SELECT raw_json FROM bestiary_lore WHERE monster_id = ?", (item_id,)).fetchone()
            if lr:
                lore = rt.render(json.loads(lr["raw_json"]).get("entries") or [], rich=True)
        cr = r["challenge_rating"] if r["challenge_rating"] not in (None, "None") else ""
        return {
            "name": r["name"],
            "subtitle": subtitle,
            "fields": _fields(("Armor Class", ac_text),
                              ("Hit Points", f"{r['hit_points']} ({r['hit_dice']})" if r["hit_dice"] else r["hit_points"]),
                              ("Speed", r["speed_text"]),
                              *[(k, v) for k, v in extra],
                              ("Passive Perception", r["passive_perception"]),
                              ("Languages", r["languages"]),
                              ("Challenge", cr),
                              ("Source", source_name(r["source_id"]))),
            "stats": stats,
            "sections": sections,
            "lore": lore,
            "audio": _audio(raw),
            "hp": r["hit_points"] or "",
            "hit_dice": r["hit_dice"] or "",
            "ac": ac_text.split(" ")[0] if ac_text else "",
            "cr": r["challenge_rating"] or "",
            "size": r["size"] or "",
        }
    if cat == "items":
        r = db.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r)
        value = r["value"]
        rarity = (r["rarity"] or "").title() if (r["rarity"] or "none") != "none" else ""
        body = rt.description(raw.get("entries"), rich=True) if raw else ""
        return {
            "name": r["name"],
            "subtitle": " ".join(x for x in (rarity, r["kind"] or "") if x),
            "fields": _fields(("Attunement", r["attunement"] or ("Required" if r["requires_attunement"] else "")),
                              ("Value", f"{value / 100:g} gp" if value else ""),
                              ("Weight", f"{r['weight']:g} lb" if r["weight"] else ""),
                              ("Source", source_name(r["source_id"]))),
            "body": body or strip_tags(r["description"]),
        }
    if cat == "rules":
        r = db.execute("SELECT * FROM rules_glossary WHERE id = ?", (item_id,)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r)
        return {"name": r["term"], "subtitle": r["category"] or "",
                "fields": _fields(("Source", source_name(r["source_id"]))),
                "body": rt.description(raw.get("entries"), rich=True) if raw else strip_tags(r["description"])}
    if cat == "species":
        r = db.execute("SELECT * FROM species WHERE id = ?", (item_id,)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r)
        named = [e for e in (raw or {}).get("entries") or [] if isinstance(e, dict) and e.get("name")]
        if named:
            sections = [{"kind": "Trait", "name": rt.text(e["name"], True).rstrip("."), "body": rt.render(e.get("entries") or [], rich=True)}
                        for e in named]
        else:
            sections = [{"kind": "Trait", "name": t["name"], "body": strip_tags(t["description"])}
                        for t in db.execute("SELECT name, description FROM species_traits WHERE species_id = ? ORDER BY id", (item_id,))]
        return {
            "name": r["name"], "subtitle": r["size"] or "",
            "fields": _fields(("Size", r["size"]), ("Speed", species_speed_text(r) if "species_speed_text" in globals() else r["speed_text"]),
                              ("Ability Bonuses", r["ability_bonuses"]), ("Source", source_name(r["source_id"]))),
            "sections": sections,
            "audio": _audio(raw),
        }
    if cat == "feats":
        r = db.execute("SELECT * FROM feats WHERE id = ?", (item_id,)).fetchone() if feats_available() else None
        if not r:
            abort(404)
        raw = _raw(r)
        return {
            "name": r["name"],
            "subtitle": ", ".join(x for x in (f"{r['category']} Feat" if r["category"] else "Feat", book_name(r["source_abbr"])) if x),
            "fields": _fields(("Prerequisite", r["prerequisite"]), ("Ability Score Increase", r["ability"]),
                              ("Repeatable", "Yes" if r["repeatable"] else ""), ("Source", source_name(r["source_id"]))),
            "body": rt.description(raw.get("entries"), rich=True) if raw else r["description"],
            "note": "Feat bonuses and effects are not applied to character sheets automatically.",
        }
    if cat == "backgrounds":
        r = db.execute("SELECT * FROM backgrounds WHERE id = ?", (item_id,)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r)
        return {
            "name": r["name"], "subtitle": "Background",
            "fields": _fields(("Skills", r["skills"]), ("Tools", r["tools"]), ("Languages", r["languages"]),
                              ("Ability Scores", r["ability_desc"]), ("Feat", r["feat"]),
                              ("Feature", r["feature_name"]), ("Source", source_name(r["source_id"]))),
            "body": rt.description(raw.get("entries"), rich=True) if raw else strip_tags(r["description"]),
        }
    if cat in EXTRA_CATS:
        r = db.execute("SELECT * FROM compendium_extra WHERE id = ? AND cat = ?", (item_id, cat)).fetchone()
        if not r:
            abort(404)
        raw = _raw(r) or {}
        return {"name": r["name"], "subtitle": r["subtitle"] or "",
                "fields": _fields(*json.loads(r["fields"] or "[]"), ("Source", source_name(r["source_id"]))),
                "body": rt.description(raw.get("entries"), rich=True)}
    abort(404)


level_up.register(sys.modules[__name__])


def _exit_with_parent():
    """The Node server holds our stdin open; when it goes away (even if killed), exit too."""
    def watch():
        try:
            while sys.stdin.read(1024):
                pass
        except Exception:
            pass
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


if __name__ == "__main__":
    HB.sync()  # makes the rules database if there is none
    if os.environ.get("ORACLE_WATCH_PARENT") == "1":
        _exit_with_parent()
    port = int(os.environ.get("ORACLE_SHEETS_PORT", "5057"))
    app.run(host="127.0.0.1", port=port, debug=False, use_reloader=False)

