"""Writes pack entries (docs/SRD-IMPORT.md) into the rules database, and removes them again.

An entry keeps its id for as long as its name and source stay the same, so importing a newer file never
breaks a character sheet or an encounter that uses it.
"""
import json
import os
import re
import sqlite3

import rulestext as rt

HERE = os.path.dirname(os.path.abspath(__file__))
# The sheets tell the two rulesets apart by these source ids, so they are fixed.
SOURCES = {"2014": (2, "PHB", "SRD 5.1 (2014 rules)"), "2024": (4, "XPHB", "SRD 5.2.1 (2024 rules)")}
HOMEBREW = 1000       # source id of the DM's own entries
HOMEBREW_IDS = 1_000_000  # and where their entry ids start

SHORT = {"strength": "str", "dexterity": "dex", "constitution": "con", "intelligence": "int", "wisdom": "wis", "charisma": "cha"}
LONG = {v: k.title() for k, v in SHORT.items()}
ARMOR_CODE = {"light": "LA", "medium": "MA", "heavy": "HA", "shield": "S"}
DAMAGE_LETTER = {"slashing": "S", "piercing": "P", "bludgeoning": "B", "acid": "A", "cold": "C", "fire": "F", "force": "O",
                 "lightning": "L", "necrotic": "N", "poison": "I", "psychic": "Y", "radiant": "R", "thunder": "T"}
PROPERTY_CODE = {"ammunition": "A", "finesse": "F", "heavy": "H", "light": "L", "loading": "LD", "reach": "R",
                 "special": "S", "thrown": "T", "two-handed": "2H", "versatile": "V"}
AREA_TAG = {"sphere": "S", "cone": "N", "line": "L", "cube": "C", "cylinder": "Y", "wall": "W", "hemisphere": "H",
            "square": "Q", "emanation": "R", "radius": "R"}
FEAT_CODE = {"Fighting Style": "FS", "Epic Boon": "EB", "General": "G", "Origin": "O"}
EXTRA_CATS = ("options", "deities", "languages", "hazards", "vehicles", "objects", "rewards", "facilities")
KINDS = ("classes", "subclasses", "spells", "monsters", "items", "feats", "backgrounds", "species", "rules") + EXTRA_CATS
TABLE = {"classes": ("classes", "name"), "subclasses": ("subclasses", "name"), "spells": ("spells", "name"),
         "monsters": ("bestiary", "name"), "items": ("items", "name"), "feats": ("feats", "name"),
         "backgrounds": ("backgrounds", "name"), "species": ("species", "name"), "rules": ("rules_glossary", "term"),
         **{c: ("compendium_extra", "name") for c in EXTRA_CATS}}
CHILDREN = {"spells": (("spell_damage", "spell_id"), ("spell_classes", "spell_id")),
            "monsters": (("bestiary_abilities", "monster_id"), ("bestiary_lore", "monster_id")),
            "items": (("weapons", "item_id"), ("armor", "item_id"), ("wondrous_items", "item_id")),
            "species": (("species_traits", "species_id"), ("species_spells", "species_id"))}


def connect(path):
    """Opens the rules database, making an empty one if there is none."""
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    con = sqlite3.connect(path, timeout=15)
    con.row_factory = sqlite3.Row
    with open(os.path.join(HERE, "schema.sql"), encoding="utf-8") as fh:
        con.executescript(fh.read())
    return con


def _s(v):
    return "" if v is None else str(v).strip()


def _list(v):
    return [x for x in v if x not in (None, "")] if isinstance(v, (list, tuple)) else [v] if v not in (None, "") else []


def _int(v, default=None):
    m = re.search(r"-?\d+", str(v if v is not None else ""))
    return int(m.group()) if m else default


def _ability(v):
    v = _s(v).lower()
    return SHORT.get(v, v[:3] if v[:3] in LONG else "")


def coins(v):
    """'15 gp' as copper pieces."""
    if isinstance(v, (int, float)):
        return int(round(v * 100)) or None
    m = re.match(r"\s*([\d,.]+)\s*(cp|sp|ep|gp|pp)?", _s(v), re.I)
    if not m or not re.search(r"\d", m.group(1)):
        return None
    worth = {"cp": 1, "sp": 10, "ep": 50, "gp": 100, "pp": 1000}[(m.group(2) or "gp").lower()]
    try:
        return int(round(float(m.group(1).replace(",", "")) * worth)) or None
    except ValueError:
        return None


# ---------------------------------------------------------------- what each kind of entry becomes

def _range(text, area):
    t = text.lower()
    m = re.search(r"\((\d+)[- ]?(foot|feet|ft\.?|mile)[- ]*(?:radius )?(\w+)\)", t)
    if t.startswith("self"):
        if m:
            kind = m.group(3) if m.group(3) in AREA_TAG else "radius"
            return {"type": kind, "distance": {"type": "miles" if m.group(2) == "mile" else "feet", "amount": int(m.group(1))}}
        return {"type": "point", "distance": {"type": "self"}}
    if t.startswith("touch"):
        return {"type": "point", "distance": {"type": "touch"}}
    n = re.match(r"([\d,]+)\s*(feet|foot|ft|miles?)", t)
    if n:
        return {"type": "point", "distance": {"type": "miles" if n.group(2).startswith("mile") else "feet",
                                              "amount": int(n.group(1).replace(",", ""))}}
    return {"type": "special"}


def spell(e):
    desc, higher = rt.tidy(e.get("description")), rt.tidy(e.get("higher_levels"))
    area = e.get("area") if isinstance(e.get("area"), dict) else {}
    rng = _s(e.get("range"))
    dur = _s(e.get("duration")) or "Instantaneous"
    conc = bool(e.get("concentration")) or dur.lower().startswith("concentration")
    if conc and not dur.lower().startswith("concentration"):
        dur = "Concentration, " + (dur[:1].lower() + dur[1:] if dur.lower().startswith("up to") else f"up to {dur}")
    level = max(0, min(9, _int(e.get("level"), 0)))
    raw = {"entries": [desc], "range": _range(rng, area),
           "duration": [{"type": "instant" if dur.lower().startswith("instant") else "timed", "concentration": conc}]}
    if higher:
        title = "Cantrip Upgrade" if level == 0 else "At Higher Levels"
        raw["entriesHigherLevel"] = [{"name": title, "entries": [higher]}]
    saves = [LONG[a].lower() for a in map(_ability, _list(e.get("saves"))) if a]
    if saves:
        raw["savingThrow"] = saves
    attack = _s(e.get("attack")).lower()
    if attack[:1] in ("m", "r"):
        raw["spellAttack"] = [attack[0].upper()]
    types = [_s(t).lower() for t in _list(e.get("damage_types")) if _s(t).lower() in DAMAGE_LETTER]
    if types:
        raw["damageInflict"] = types
    if e.get("healing"):
        raw["miscTags"] = ["HL"]
    if _s(area.get("shape")).lower() in AREA_TAG:
        raw["areaTags"] = [AREA_TAG[_s(area["shape"]).lower()]]
    dice = _s(e.get("damage")).replace(" ", "")
    steps = e.get("cantrip_damage") if isinstance(e.get("cantrip_damage"), dict) else {}
    if level == 0 and dice and steps:
        raw["scalingLevelDice"] = [{"scaling": {str(k): str(v).replace(" ", "") for k, v in {"1": dice, **steps}.items()}}]
    cols = {"level": level, "school": _s(e.get("school")).title(), "casting_time": _s(e.get("casting_time")), "range": rng,
            "components": _s(e.get("components")), "duration": dur, "concentration": int(conc), "ritual": int(bool(e.get("ritual"))),
            "description": rt.description(raw["entries"], raw.get("entriesHigherLevel"))}

    def after(con, sid, ctx):
        if dice:
            con.execute("INSERT INTO spell_damage (spell_id, base_damage, damage_types, level_increases, description) VALUES (?, ?, ?, ?, ?)",
                        (sid, dice, json.dumps(types), "[]", rt.plain(higher)))
        for name in dict.fromkeys(_s(c).lower() for c in _list(e.get("classes"))):
            rows = con.execute("SELECT id, source_id FROM classes WHERE name = ? COLLATE NOCASE", (name,)).fetchall()
            same = [r for r in rows if r["source_id"] == ctx["source_id"]]
            for r in same or rows:  # a class of the same rules if there is one, else every class of that name
                con.execute("INSERT OR IGNORE INTO spell_classes (spell_id, class_id) VALUES (?, ?)", (sid, r["id"]))
    return cols, raw, after


BLOCKS = (("traits", "trait"), ("actions", "action"), ("bonus_actions", "bonus"), ("reactions", "reaction"),
          ("legendary_actions", "legendary"), ("mythic_actions", "mythic"))


def _signed(d):
    return {k: (f"{int(v):+d}" if isinstance(v, (int, float)) else _s(v)) for k, v in (d or {}).items() if v not in (None, "")} \
        if isinstance(d, dict) else {}


def monster(e):
    a = {_ability(k): v for k, v in (e.get("abilities") or {}).items()} if isinstance(e.get("abilities"), dict) else {}
    raw = {"save": _signed({_ability(k): v for k, v in (e.get("saves") or {}).items()} if isinstance(e.get("saves"), dict) else {}),
           "skill": _signed(e.get("skills"))}
    for key, to in (("vulnerabilities", "vulnerable"), ("resistances", "resist"), ("immunities", "immune"),
                    ("condition_immunities", "conditionImmune"), ("senses", "senses"), ("gear", "gear")):
        v = e.get(key)
        raw[to] = ", ".join(map(_s, v)) if isinstance(v, list) else _s(v)
    for key, to in BLOCKS:
        raw[to] = [{"name": _s(b.get("name")), "entries": [rt.tidy(b.get("description"))]}
                   for b in _list(e.get(key)) if isinstance(b, dict)]
    if e.get("legendary_intro") and raw["legendary"]:
        raw["legendary"].insert(0, {"name": "Legendary Actions", "entries": [rt.tidy(e["legendary_intro"])]})
    raw = {k: v for k, v in raw.items() if v}
    cols = {"size": _s(e.get("size")).title().replace(" Or ", " or "), "type": _s(e.get("type")).lower(), "subtype": _s(e.get("subtype")) or None,
            "alignment": _s(e.get("alignment")).lower() or None, "challenge_rating": _s(e.get("cr")), "armor_class": _s(e.get("ac")),
            "hit_points": _s(e.get("hp")), "hit_dice": _s(e.get("hit_dice")).replace(" ", "") or None, "speed_text": _s(e.get("speed")),
            "str": _int(a.get("str"), 10), "dex": _int(a.get("dex"), 10), "con": _int(a.get("con"), 10),
            "inte": _int(a.get("int"), 10), "wis": _int(a.get("wis"), 10), "cha": _int(a.get("cha"), 10),
            "passive_perception": _s(e.get("passive_perception")) or None, "languages": _s(e.get("languages")) or None,
            "environments": ", ".join(map(_s, _list(e.get("environments")))) or None}

    def after(con, mid, ctx):
        for kind, name, body in rt.monster_sections(raw):
            con.execute("INSERT INTO bestiary_abilities (monster_id, kind, name, description) VALUES (?, ?, ?, ?)", (mid, kind, name, body))
        lore = rt.tidy(e.get("description"))
        if lore:
            con.execute("INSERT INTO bestiary_lore (monster_id, description, raw_json) VALUES (?, ?, ?)",
                        (mid, rt.plain(lore), json.dumps({"entries": [lore]}, ensure_ascii=False)))
    return cols, raw, after


def _weapon_text(e, props):
    out = [f"{_s(e.get('category')).title()} {'ranged' if _ranged(e) else 'melee'} weapon".strip().capitalize() + "."]
    if e.get("damage"):
        two = f", or {_s(e['versatile_damage'])} with two hands" if e.get("versatile_damage") else ""
        out.append(f"Damage: {_s(e['damage'])} {_s(e.get('damage_type')).lower()}".rstrip() + f"{two}.")
    if e.get("range"):
        out.append(f"Range: {_s(e['range'])} feet.")
    if props:
        out.append(f"Properties: {', '.join(props)}.")
    if e.get("mastery"):
        out.append(f"Mastery: {_s(e['mastery'])}.")
    return "\n".join(out)


def _ranged(e):
    """A weapon with a range is a ranged weapon, unless it is thrown."""
    props = {_s(p).lower() for p in _list(e.get("properties"))}
    return bool(e.get("ranged")) if "ranged" in e else bool(e.get("range")) and "thrown" not in props


def _armor_text(e, kind):
    if kind == "shield":
        return f"A Shield. It adds {_int(e.get('ac'), 2)} to your Armor Class."
    dex = {"light": " + your Dexterity modifier", "medium": " + your Dexterity modifier (up to 2)"}.get(kind, "")
    out = [f"{kind.title()} armor.", f"Armor Class: {_int(e.get('ac'), 10)}{dex}."]
    if e.get("strength"):
        out.append(f"Strength needed: {_int(e['strength'])}.")
    if e.get("stealth_disadvantage"):
        out.append("Disadvantage on Dexterity (Stealth) checks.")
    return "\n".join(out)


def item(e):
    kind = _s(e.get("type")).lower() or "item"
    props = [_s(p).title() for p in _list(e.get("properties"))]
    armor = _s(e.get("armor")).lower()
    armor = armor if armor in ARMOR_CODE else "shield" if kind == "shield" else ""
    weapon = kind == "weapon" and bool(e.get("damage") or e.get("damage_type") or e.get("category"))
    rarity = _s(e.get("rarity")).lower()
    magic = rarity not in ("", "none")
    attune = e.get("attunement")
    desc = rt.tidy(e.get("description"))
    if not magic or e.get("damage") or e.get("ac"):
        facts = _weapon_text(e, props) if weapon else _armor_text(e, armor) if armor else ""
        desc = "\n\n".join(x for x in (facts, desc) if x)
    bonus = _int(e.get("bonus"))
    code = ARMOR_CODE.get(armor) or ("R" if _ranged(e) else "M" if weapon else "") or None
    raw = {"entries": [desc] if desc else [], "name": _s(e.get("name"))}
    if code:
        raw["type"] = code
    if armor and e.get("ac"):
        raw["ac"] = _int(e["ac"])
    ac_bonus = _int(e.get("ac_bonus")) or (bonus if armor else None)
    if ac_bonus:
        raw["bonusAc"] = f"{ac_bonus:+d}"
    cols = {"kind": "base item" if (weapon or armor) and not magic else kind if kind not in ("weapon", "armor", "shield") else f"magic {kind}",
            "item_type": code, "category": code or "", "rarity": rarity or "none",
            "attunement": _s(attune) if isinstance(attune, str) and attune.strip() else None, "requires_attunement": int(bool(attune)),
            "value": coins(e.get("value")), "weight": float(m.group()) if (m := re.search(r"\d+(\.\d+)?", _s(e.get("weight")))) and float(m.group()) else None,
            "description": rt.plain(desc)}

    def after(con, iid, ctx):
        if weapon:
            codes = [PROPERTY_CODE.get(p.lower()) for p in props]
            con.execute("""INSERT INTO weapons (item_id, weapon_category, damage, damage_two_handed, damage_type, range, properties, bonus)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                        (iid, _s(e.get("category")).lower() or None, _s(e.get("damage")) or None, _s(e.get("versatile_damage")) or None,
                         DAMAGE_LETTER.get(_s(e.get("damage_type")).lower()), _s(e.get("range")) or None,
                         json.dumps([c for c in codes if c]), f"{bonus:+d}" if bonus else None))
        if armor:
            con.execute("INSERT INTO armor (item_id, armor_class, bonus_ac, strength_required, stealth_disadvantage) VALUES (?, ?, ?, ?, ?)",
                        (iid, _s(_int(e.get("ac"), 2 if armor == "shield" else None)) or None, raw.get("bonusAc"),
                         _s(_int(e.get("strength"))) or None, int(bool(e.get("stealth_disadvantage")))))
    return cols, raw, after


def _twenty(v):
    """A class table column as 20 values (a shorter list repeats its last one)."""
    v = list(v) if isinstance(v, (list, tuple)) else []
    return (v + [v[-1]] * 20)[:20] if v else []


def class_(e):
    raw = {}
    for key, to in (("cantrips", "cantripProgression"), ("prepared", "preparedSpellsProgression"), ("known", "spellsKnownProgression")):
        if e.get(key):
            raw[to] = [_int(x, 0) for x in _twenty(e[key])]
    if e.get("spellbook"):
        raw["spellsKnownProgressionFixed"] = [_int(x, 0) for x in _twenty(e["spellbook"])]
    ability = _ability(e.get("spell_ability"))
    if e.get("prepared_formula") in ("level", "half level") and ability and "preparedSpellsProgression" not in raw:
        raw["preparedSpells"] = f"<$level$>{' / 2' if e['prepared_formula'] == 'half level' else ''} + <${ability}_mod$>"
    if isinstance(e.get("arcanum"), dict):
        raw["spellsKnownProgressionFixedByLevel"] = {str(k): {str(v): 1} for k, v in e["arcanum"].items()}
    table = [c for c in _list(e.get("table")) if isinstance(c, dict) and c.get("values")]
    if table:
        cols = [_twenty(c["values"]) for c in table]
        raw["classTableGroups"] = [{"colLabels": [_s(c.get("label")) for c in table],
                                    "rows": [[_s(c[i]) or "–" for c in cols] for i in range(20)]}]
    picks = {}
    for f in _list(e.get("features")):
        cat = f.get("feat_category")
        if cat in FEAT_CODE:
            picks.setdefault((_s(f.get("name")), cat), {})[str(_int(f.get("level"), 1))] = 1
    if picks:
        raw["featProgression"] = [{"name": n, "category": [FEAT_CODE[c]], "progression": p} for (n, c), p in picks.items()]
    caster = {"full": "full", "half": "artificer", "half from level 2": "1/2", "third": "1/3", "pact": "pact"}.get(_s(e.get("caster")).lower())
    primary = [[LONG[a] for a in map(_ability, _list(g)) if a] for g in _list(e.get("primary"))]
    cols = {"hit_die": f"1d{_int(e.get('hit_die'), 8)}", "spellcasting_ability": ability if caster and ability else None,
            "caster_progression": caster if ability else None, "saves": json.dumps([LONG[a] for a in map(_ability, _list(e.get("saves"))) if a]),
            "primary_ability": json.dumps([p for p in primary if p]), "mc_profs": _s(e.get("multiclass_proficiencies"))}

    def after(con, cid, ctx):
        con.execute("DELETE FROM class_features WHERE class_id = ? AND subclass_id IS NULL", (cid,))
        _features(con, cid, None, e, ctx)
    return cols, raw, after


def _features(con, cid, sid, e, ctx):
    for f in _list(e.get("features")):
        if isinstance(f, dict) and _s(f.get("name")):
            con.execute("INSERT INTO class_features (class_id, subclass_id, name, level, description, source_id) VALUES (?, ?, ?, ?, ?, ?)",
                        (cid, sid, _s(f["name"]), max(1, min(20, _int(f.get("level"), 1))), rt.plain(rt.tidy(f.get("description"))), ctx["source_id"]))


def background(e):
    desc = rt.tidy(e.get("description"))
    feature = _s(e.get("feature_name"))
    body = "\n\n".join(x for x in (desc, f"**Feature: {feature}.** {rt.tidy(e.get('feature'))}" if feature and e.get("feature") else "",
                                   f"**Equipment.** {rt.tidy(e.get('equipment'))}" if e.get("equipment") else "") if x)
    join = lambda k: ", ".join(map(_s, _list(e.get(k))))
    return {"skills": join("skills"), "tools": join("tools"), "languages": join("languages"), "ability_desc": join("ability_scores"),
            "feat": _s(e.get("feat")), "feature_name": feature, "equipment": rt.plain(rt.tidy(e.get("equipment"))),
            "description": rt.plain(body)}, {"entries": [body]}, None


def species(e):
    traits = [(_s(t.get("name")).rstrip("."), rt.tidy(t.get("description"))) for t in _list(e.get("traits")) if isinstance(t, dict)]
    speed = _s(e.get("speed"))
    speed = f"{speed} ft." if speed.isdigit() else speed
    raw = {"entries": [{"name": n, "entries": [d]} for n, d in traits]}
    if e.get("description"):
        raw["entries"].insert(0, {"name": "About", "entries": [rt.tidy(e["description"])]})

    def after(con, sid, ctx):
        for n, d in traits:
            con.execute("INSERT INTO species_traits (species_id, name, description) VALUES (?, ?, ?)", (sid, n, rt.plain(d)))
        for s in _list(e.get("spells")):
            if isinstance(s, dict) and _s(s.get("name")):
                con.execute("INSERT INTO species_spells (species_id, spell_name, gain_level, note) VALUES (?, ?, ?, ?)",
                            (sid, _s(s["name"]), _int(s.get("level"), 1), _s(s.get("note")) or None))
    return {"size": _s(e.get("size")) or "Medium", "speed_text": speed or "30 ft.",
            "ability_bonuses": _s(e.get("ability_bonuses"))}, raw, after


def feat(e):
    desc = rt.tidy(e.get("description"))
    raw = {"entries": [desc]}
    picks = [a for a in map(_ability, _list(e.get("ability_choices"))) if a]
    text = _s(e.get("ability"))
    if picks:
        top = _int(e.get("ability_max"), 20)
        raw["ability"] = [{"choose": {"from": picks, "amount": 1}, "max": top}]
        text = text or f"+1 {' or '.join(LONG[a] for a in picks) if len(picks) < 6 else 'to one ability score of your choice'}"
    return {"category": _s(e.get("category")), "prerequisite": _s(e.get("prerequisite")), "ability": text,
            "repeatable": int(bool(e.get("repeatable"))), "description": rt.plain(desc)}, raw, None


def rule(e):
    desc = rt.tidy(e.get("description"))
    return {"category": _s(e.get("category")) or "Rule", "description": rt.plain(desc)}, {"entries": [desc]}, None


def extra(e):
    desc = rt.tidy(e.get("description"))
    fields = e.get("fields") if isinstance(e.get("fields"), dict) else {}
    pairs = [[_s(k), _s(v)] for k, v in fields.items() if _s(v)]
    return {"subtitle": _s(e.get("subtitle")), "fields": json.dumps(pairs, ensure_ascii=False),
            "description": rt.plain(desc)}, {"entries": [desc]}, None


BUILD = {"classes": class_, "spells": spell, "monsters": monster, "items": item, "feats": feat, "backgrounds": background,
         "species": species, "rules": rule, **{c: extra for c in EXTRA_CATS}}


# ---------------------------------------------------------------- the database

def _write(con, table, row_id, cols, new_id=None):
    if row_id is not None:
        con.execute(f"UPDATE {table} SET {', '.join(f'{c} = ?' for c in cols)} WHERE id = ?", [*cols.values(), row_id])
        return row_id
    if new_id is not None:
        cols = {"id": new_id, **cols}
    return con.execute(f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})", list(cols.values())).lastrowid


def clear_children(con, kind, row_id):
    for table, col in CHILDREN.get(kind, ()):
        con.execute(f"DELETE FROM {table} WHERE {col} = ?", (row_id,))


def put(con, kind, entry, ctx, row_id=None, new_id=None):
    """Adds or refreshes one entry; returns its id."""
    cols, raw, after = BUILD[kind](entry)
    table, name_col = TABLE[kind]
    cols = {name_col: _s(entry["name"])[:200], "source_id": ctx["source_id"], **cols, "raw_json": json.dumps(raw, ensure_ascii=False)}
    if kind == "feats":
        cols["source_abbr"] = ctx["abbr"]
    if kind in EXTRA_CATS:
        cols["cat"] = kind
    row_id = _write(con, table, row_id, cols, new_id)
    clear_children(con, kind, row_id)
    if after:
        after(con, row_id, ctx)
    con.execute("INSERT OR REPLACE INTO pack_entries (kind, entry_id, entry) VALUES (?, ?, ?)",
                (kind, row_id, json.dumps({k: v for k, v in entry.items() if v not in (None, "", [], {}, False)}, ensure_ascii=False)))
    return row_id


def delete(con, kind, row_id):
    clear_children(con, kind, row_id)
    con.execute("DELETE FROM pack_entries WHERE kind = ? AND entry_id = ?", (kind, row_id))
    con.execute(f"DELETE FROM {TABLE[kind][0]} WHERE id = ?", (row_id,))


def link_spells(con, source_id):
    """Turns the spell names in monsters' Spellcasting into links, so they open and show on the map."""
    names = sorted((r[0] for r in con.execute("SELECT DISTINCT name FROM spells")), key=len, reverse=True)
    if not names:
        return
    known = {n.lower(): n for n in names}
    rx = re.compile(r"(?<![\w\[:/])(" + "|".join(re.escape(n) for n in names) + r")(?![\w\]])", re.I)
    listed = re.compile(r"^(- )?(\*{0,2}(?:At will|Cantrips?|\d+(?:st|nd|rd|th)[ -]level|\d+/(?:day|rest)|1/day each)[^:\n]*:\*{0,2})(.*)$", re.I | re.M)
    link = lambda m: f"[[spell:{known[m.group(1).lower()]}]]"
    for r in con.execute("SELECT id, raw_json FROM bestiary WHERE source_id = ?", (source_id,)).fetchall():
        raw, changed = json.loads(r["raw_json"]), False
        for key in ("trait", "action", "bonus", "reaction", "legendary"):
            for block in raw.get(key) or []:
                if "spellcasting" not in block["name"].lower():
                    continue
                old = block["entries"][0]
                new = listed.sub(lambda m: (m.group(1) or "") + m.group(2) + rx.sub(link, m.group(3).replace("*", "")), old)
                changed |= new != old
                block["entries"] = [new]
        if changed:
            con.execute("UPDATE bestiary SET raw_json = ? WHERE id = ?", (json.dumps(raw, ensure_ascii=False), r["id"]))


def source_for(con, pack):
    """(source id, code) for a pack: the two SRDs have fixed ones, anything else gets its own."""
    src = pack.get("source") or {}
    if pack.get("srd") in SOURCES:
        sid, abbr, name = SOURCES[pack["srd"]]
        row = con.execute("SELECT name FROM sources WHERE id = ?", (sid,)).fetchone()
        if not row:
            con.execute("INSERT INTO sources (id, abbr, name) VALUES (?, ?, ?)", (sid, abbr, name))
        return sid, abbr
    name = _s(src.get("name"))[:120] or "Imported"
    abbr = (_s(src.get("abbr")) or "".join(w[0] for w in re.findall(r"\w+", name)).upper())[:20]
    if abbr.upper() in ("PHB", "XPHB", "HB"):
        abbr = f"{abbr}-2"
    row = con.execute("SELECT id FROM sources WHERE abbr = ? COLLATE NOCASE", (abbr,)).fetchone()
    if row:
        con.execute("UPDATE sources SET name = ? WHERE id = ?", (name, row["id"]))
        return row["id"], abbr
    sid = max([10] + [r[0] for r in con.execute("SELECT id FROM sources WHERE id < ?", (HOMEBREW,))]) + 1
    con.execute("INSERT INTO sources (id, abbr, name) VALUES (?, ?, ?)", (sid, abbr, name))
    return sid, abbr


def _next_id(con, table):
    """A free id below the DM's own entries (SQLite would go on from the highest, which is one of those)."""
    return con.execute(f"SELECT COALESCE(MAX(id), 0) + 1 FROM {table} WHERE id < ?", (HOMEBREW_IDS,)).fetchone()[0]


def load_pack(con, pack, log=print):
    """Puts a whole pack in the database, in one step: if anything fails, nothing is changed. Returns {kind: count}."""
    counts, skipped = {}, []
    try:
        con.execute("BEGIN IMMEDIATE")
        sid, abbr = source_for(con, pack)
        ctx = {"source_id": sid, "abbr": abbr}
        for kind in KINDS:
            entries = [e for e in _list(pack.get(kind)) if isinstance(e, dict) and _s(e.get("name"))]
            if not entries:
                continue
            table, name_col = TABLE[kind]
            have = {}
            where = " AND cat = ?" if kind in EXTRA_CATS else ""
            extra_col = "category" if kind == "rules" else "class_id" if kind == "subclasses" else "''"
            for r in con.execute(f"SELECT id, {name_col} AS n, {extra_col} AS x FROM {table} WHERE source_id = ?{where} AND id < ?",
                                 (sid, *([kind] if where else []), HOMEBREW_IDS)):
                have.setdefault((r["n"].lower(), str(r["x"] or "").lower()), r["id"])
            for e in entries:
                try:
                    con.execute("SAVEPOINT entry")
                    if kind == "subclasses":
                        _put_subclass(con, e, ctx, have)
                    else:
                        k = (_s(e["name"]).lower(), (_s(e.get("category")) or "Rule").lower() if kind == "rules" else "")
                        have[k] = put(con, kind, e, ctx, have.get(k), None if k in have else _next_id(con, table))
                    con.execute("RELEASE entry")
                    counts[kind] = counts.get(kind, 0) + 1
                except (ValueError, TypeError, KeyError, AttributeError, sqlite3.IntegrityError) as exc:
                    con.execute("ROLLBACK TO entry")
                    con.execute("RELEASE entry")
                    skipped.append(f"{kind}: {_s(e.get('name'))} ({exc})")
        link_spells(con, sid)
        con.commit()
    except BaseException:
        con.rollback()
        raise
    for line in skipped[:20]:
        log(f"  Skipped {line}")
    if len(skipped) > 20:
        log(f"  and {len(skipped) - 20} more")
    return counts


def _put_subclass(con, e, ctx, have):
    rows = con.execute("SELECT id, source_id FROM classes WHERE name = ? COLLATE NOCASE", (_s(e.get("class")),)).fetchall()
    cls = next((r for r in rows if r["source_id"] == ctx["source_id"]), rows[0] if rows else None)
    if not cls:
        raise ValueError(f"there is no class called {_s(e.get('class')) or 'nothing'}")
    k = (_s(e["name"]).lower(), str(cls["id"]))
    cols = {"class_id": cls["id"], "name": _s(e["name"]), "short_name": _s(e.get("short_name")) or _s(e["name"]),
            "description": rt.plain(rt.tidy(e.get("description"))) or None, "source_id": ctx["source_id"]}
    have[k] = _write(con, "subclasses", have.get(k), cols)
    con.execute("DELETE FROM class_features WHERE subclass_id = ?", (have[k],))
    _features(con, cls["id"], have[k], e, ctx)
