"""Armor Class and spell counts worked out from the rules. No database and no web code here: app.py
passes in plain values, so everything in this file can be tested on its own."""
import re

# ---------------------------------------------------------------------------
# Armor Class
# ---------------------------------------------------------------------------

ARMOR_TYPES = {"LA": "light", "MA": "medium", "HA": "heavy"}
SHORT = {"dexterity": "Dexterity", "constitution": "Constitution", "wisdom": "Wisdom", "charisma": "Charisma"}

# Class features that replace the normal 10 + Dexterity while no armor is worn:
# (class, subclass or None, from class level, base, further abilities, works with a Shield, name)
UNARMORED = (
    ("Barbarian", None, 1, 10, ("constitution",), True, "Unarmored Defense"),
    ("Shaman", None, 1, 10, ("constitution",), True, "Unarmored Defense"),
    ("Monk", None, 1, 10, ("wisdom",), False, "Unarmored Defense"),
    ("Bard", "College of Dance", 3, 10, ("charisma",), False, "Unarmored Defense"),
    ("Paladin", "Oath of the Noble Genies", 3, 10, ("charisma",), True, "Genie's Splendor"),
    ("Sorcerer", "Draconic Bloodline", 1, 13, (), True, "Draconic Resilience"),
    ("Sorcerer", "Draconic Sorcery", 3, 10, ("charisma",), True, "Draconic Resilience"),
    ("Mystic", "Order of the Immortal", 1, 10, ("constitution",), False, "Immortal Durability"),
)

# Items that give a base Armor Class while no armor is worn: base, highest Dexterity counted (None = all).
BASE_ITEMS = {
    "robe of the archmagi": (15, None),
    "pride silk outfit": (11, None),
    "barrier tattoo (small)": (12, None),
    "barrier tattoo (medium)": (15, 2),
    "barrier tattoo (large)": (18, 0),
}

# Their bonus is a reaction, lasts a moment or belongs to a vehicle, so it is not part of the normal AC.
PASSING_BONUS = {
    "quarterstaff of the acrobat", "flying chariot", "war horn of valor",
    "rod of alertness", "true-ice shards (dagger)", "platinum scarf",
}

# Species traits that change the Armor Class; the numbers are read from the trait's text.
SPECIES_TRAITS = {"natural armor", "armored casing", "grit", "chameleon carapace", "integrated protection"}


def _int(value):
    m = re.search(r"[+-]?\d+", str(value if value is not None else ""))
    return int(m.group()) if m else None


def armor_info(item, raw):
    """What an item does for Armor Class: {"slot", "kind", "ac", "bonus", ...}, or None when it does nothing.
    slot: "armor" and "shield" (one of each can be worn), "other" (switched on by itself), or "" (counts
    while attuned)."""
    code = str(raw.get("type") or "").split("|")[0]
    name = str(raw.get("name") or item.get("name") or "").lower()
    text = str(raw.get("_text") or "")
    attune = bool(item.get("requires_attunement"))
    bonus = 0 if name in PASSING_BONUS else (_int(raw.get("bonusAc")) or 0)
    base = {"bonus": bonus, "attune": attune, "cap": None, "no_armor": False, "no_shield": False}
    if code in ARMOR_TYPES:
        ac = _int(item.get("armor_class")) or _int(raw.get("ac"))
        if not ac:
            return None
        kind = ARMOR_TYPES[code]
        cap = 0 if kind == "heavy" else 2 if kind == "medium" else None
        if kind == "medium" and "dexterityMax" in raw and raw["dexterityMax"] is None:
            cap = None
        return {**base, "slot": "armor", "kind": kind, "ac": ac, "cap": cap}
    if code == "S":
        return {**base, "slot": "shield", "kind": "shield", "ac": _int(item.get("armor_class")) or _int(raw.get("ac")) or 2}
    if name in BASE_ITEMS:
        ac, cap = BASE_ITEMS[name]
        return {**base, "slot": "" if attune else "other", "kind": "base", "ac": ac, "cap": cap}
    if bonus:
        return {**base, "slot": "" if attune else "other", "kind": "bonus", "ac": 0,
                "no_armor": bool(re.search(r"wearing no armor|(not|n't) (wear|wearing)( any)? armor", text, re.I)),
                "no_shield": bool(re.search(r"(using|use) no shield|(n't|not) using a shield|or use a shield", text, re.I))}
    return None


def default_worn(infos, worn=None):
    """Adds items that nothing stops from being worn: the first armor, the first Shield, other worn items.
    infos: [(item id, armor_info)]."""
    out = dict(worn or {})
    slot_of = {i: a["slot"] for i, a in infos if a}
    for i, a in infos:
        if a and a["slot"] and i not in out and (
                a["slot"] == "other" or not any(slot_of.get(w) == a["slot"] for w in out)):
            out[i] = 0
    return out


def clean_worn(raw, infos):
    """The worn items as {item id: extra bonus}, with only carried, wearable items and one armor and one Shield."""
    slot_of = {i: a["slot"] for i, a in infos if a and a["slot"]}
    out, full = {}, set()
    for key, bonus in (raw.items() if isinstance(raw, dict) else []):
        if not str(key).isdigit() or int(key) not in slot_of:
            continue
        slot = slot_of[int(key)]
        if slot in full:
            continue
        if slot != "other":
            full.add(slot)
        out[int(key)] = max(-9, min(9, _int(bonus) or 0))
    return out


def species_armor(traits):
    """[(base, abilities, with armor too, trait name)] and [(bonus, trait name)] from species trait texts."""
    bases, bonuses = [], []
    for name, text in traits:
        if str(name or "").strip().lower() not in SPECIES_TRAITS:
            continue
        text = str(text or "")
        label = str(name).strip()
        m = re.search(r"\+(\d) bonus to (?:your )?(?:Armor Class|AC)\b", text, re.I)
        if m:
            bonuses.append((int(m.group(1)), label))
            continue
        m = re.search(r"(?:Armor Class|AC)\b[^.]*?\b(1\d)\s*(?:\+|plus)\s*(?:your )?(Dexterity|Constitution)", text, re.I)
        if m:
            bases.append((int(m.group(1)), (m.group(2).lower(),), "if the armor you wear" in text, label))
            continue
        m = re.search(r"base (?:AC|Armor Class) of (1\d)", text, re.I)
        if m:
            bases.append((int(m.group(1)), (), True, label))
    return bases, bonuses


def armor_class(mods, items=(), worn=None, attuned=(), classes=(), feats=(), traits=()):
    """The best Armor Class the character qualifies for: {"total", "parts": [[label, number], ...], "text"}.

    mods: {"dexterity": 3, ...}; items: [(id, name, armor_info)]; worn: {id: extra bonus}; attuned: ids;
    classes: [(class, subclass, class level)]; feats: names; traits: [(name, text)]."""
    worn = worn or {}
    feats = {str(f).strip().lower() for f in feats}
    magic = lambda i, a: a["bonus"] if not a["attune"] or i in attuned else 0
    dex = mods.get("dexterity", 0)
    on = [(i, n, a) for i, n, a in items if a and (i in worn if a["slot"] else i in attuned)]
    armor = next(((i, n, a) for i, n, a in on if a["slot"] == "armor"), None)
    shield = next(((i, n, a) for i, n, a in on if a["slot"] == "shield"), None)

    options = []  # (parts, works with a Shield)
    def dex_part(cap=None):
        return ["Dexterity", dex if cap is None else 0 if cap == 0 else min(dex, cap)]
    if armor:
        i, name, a = armor
        cap = a["cap"]
        if a["kind"] == "medium" and cap == 2 and "medium armor master" in feats and mods.get("dexterity", 0) >= 3:
            cap = 3
        options.append(([[name, a["ac"] + magic(i, a) + worn[i]], dex_part(cap)], True))
    else:
        options.append(([["Unarmored", 10], dex_part()], True))
        for cls, sub, level, base, extra, with_shield, label in UNARMORED:
            if any(c.lower() == cls.lower() and lv >= level and (sub is None or (s or "").lower() == sub.lower())
                   for c, s, lv in classes):
                options.append(([[label, base], dex_part()] + [[SHORT[k], mods.get(k, 0)] for k in extra], with_shield))
        if "dragon hide" in feats:
            options.append(([["Dragon Hide", 13], dex_part()], True))
        for i, name, a in on:
            if a["kind"] == "base":
                options.append(([[name, a["ac"]], dex_part(a["cap"])], True))
    bases, bonuses = species_armor(traits)
    for base, abilities, with_armor, label in bases:
        if with_armor or not armor:
            options.append(([[label, base]] + [[SHORT[k], mods.get(k, 0)] for k in abilities], True))

    shield_value = shield[2]["ac"] + magic(shield[0], shield[2]) + worn[shield[0]] if shield else 0
    usable = [parts for parts, with_shield in options if with_shield or not shield]
    parts = max(usable, key=lambda p: sum(n for _, n in p))
    parts = [list(p) for p in parts]
    if shield:
        parts.append([shield[1], shield_value])
    for i, name, a in on:
        if a["kind"] == "bonus" and a["bonus"] and not (a["no_armor"] and armor) and not (a["no_shield"] and shield):
            parts.append([name, a["bonus"]])
    parts += [[label, n] for n, label in bonuses]
    if armor and "defense" in feats:
        parts.append(["Defense", 1])
    if armor and armor[2]["kind"] == "heavy" and any(
            c.lower() == "cleric" and (s or "").lower() == "forge domain" and lv >= 6 for c, s, lv in classes):
        parts.append(["Soul of the Forge", 1])
    total = max(0, sum(n for _, n in parts))
    parts = [p for k, p in enumerate(parts) if k == 0 or p[1]]
    text = ", ".join(f"{label} {n}" if k == 0 else f"{label} {n:+d}" for k, (label, n) in enumerate(parts))
    return {"total": total, "parts": parts, "text": text}


# ---------------------------------------------------------------------------
# Spell counts
# ---------------------------------------------------------------------------

# Subclasses that cast from the Wizard list with a third of their levels, from class level 3.
THIRD_CASTERS = {("fighter", "eldritch knight"): 2, ("rogue", "arcane trickster"): 3}  # cantrips at level 3
THIRD_SPELLS = (0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8, 9, 10, 10, 11, 11, 11, 12, 13)


def third_caster(class_name, subclass, level):
    return level >= 3 and (str(class_name or "").lower(), str(subclass or "").lower()) in THIRD_CASTERS


def _at(seq, level):
    return int(seq[min(level, len(seq)) - 1] or 0) if isinstance(seq, list) and seq else None


def spell_limits(raw, level, mods, max_level, third=None, rules="2024"):
    """How many cantrips and spells a class has at a class level, from its class table.
    {"cantrips", "spells", "word": "Prepared" or "Known", "book", "arcanum": [spell levels]}; None = not in the data."""
    out = {"cantrips": None, "spells": None, "word": "Prepared", "book": None, "arcanum": []}
    if third:
        out["cantrips"] = THIRD_CASTERS[third] + (1 if level >= 10 else 0)
        out["spells"] = THIRD_SPELLS[level - 1]
        out["word"] = "Known" if rules == "2014" else "Prepared"
        return out
    if not raw:
        return out
    out["cantrips"] = _at(raw.get("cantripProgression"), level) or 0
    if raw.get("preparedSpellsProgression"):
        out["spells"] = _at(raw["preparedSpellsProgression"], level)
    elif raw.get("spellsKnownProgression"):
        out["spells"], out["word"] = _at(raw["spellsKnownProgression"], level), "Known"
    elif raw.get("preparedSpells"):  # such as "<$level$> / 2 + <$int_mod$>"
        formula = str(raw["preparedSpells"])
        short = re.search(r"<\$(\w{3})_mod\$>", formula)
        ability = {"int": "intelligence", "wis": "wisdom", "cha": "charisma"}.get(short.group(1) if short else "")
        out["spells"] = max(1, (level // 2 if "/ 2" in formula else level) + mods.get(ability, 0))
    if max_level == 0:
        out["spells"] = 0
    if raw.get("spellsKnownProgressionFixed"):
        out["book"] = sum(int(n) for n in raw["spellsKnownProgressionFixed"][:level])
    fixed = raw.get("spellsKnownProgressionFixedByLevel") or {}
    out["arcanum"] = sorted(int(sl) for at, gains in fixed.items() if int(at) <= level for sl in gains)
    return out


def ordinal(n):
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def spell_plan(casting, slots):
    """What to show next to a character's spells. casting: [{"class", "level", "limits", "max_level"}];
    slots: the sheet's slots. The picks themselves are counted by the page."""
    if not casting:
        return None
    limits = [c["limits"] for c in casting]
    total = lambda key: None if any(x[key] is None for x in limits) else sum(x[key] for x in limits)
    has_book = any(x["book"] for x in limits)
    spells = None if any(x["spells"] is None for x in limits) else sum(x["book"] or x["spells"] for x in limits)
    one = limits[0] if len(limits) == 1 else None
    levels = {}
    for s in slots:
        row = levels.setdefault(s["level"], {"level": s["level"], "name": ordinal(s["level"]), "slots": 0, "pact": 0, "arcanum": 0})
        row["pact" if s["label"] == "Pact" else "slots"] += s["count"]
    arcanum = sorted(lv for x in limits for lv in x["arcanum"])
    for lv in arcanum:
        levels.setdefault(lv, {"level": lv, "name": ordinal(lv), "slots": 0, "pact": 0, "arcanum": 0})["arcanum"] += 1
    max_level = max((c["max_level"] or 0 for c in casting), default=0)
    for lv in range(1, max_level + 1):
        levels.setdefault(lv, {"level": lv, "name": ordinal(lv), "slots": 0, "pact": 0, "arcanum": 0})
    lines = []
    for c in casting:
        x = c["limits"]
        bits = [f"{x['cantrips']} cantrip{'' if x['cantrips'] == 1 else 's'}"] if x["cantrips"] else []
        if x["book"]:
            bits.append(f"{x['book']} spells in the spellbook")
        if x["spells"] is not None:
            bits.append(f"{x['spells']} {x['word'].lower()}")
        if bits and len(casting) > 1:
            lines.append(f"{c['class']}: {', '.join(bits)}")
    if not max_level and not any(x["cantrips"] for x in limits):
        return None  # a 2014 Paladin or Ranger at level 1
    return {
        "cantrips": total("cantrips"), "spells": spells,
        "word": ("Spellbook" if has_book else f"{one['word']} spells") if one else "Spells",
        "prepare": one["spells"] if one and has_book else None,
        "max_level": max_level, "arcanum": arcanum,
        "levels": [levels[k] for k in sorted(levels)],
        "lines": lines,
    }


def count_picks(plan, picked_levels):
    """The plan with the character's picks counted in (same rules as the editor's script)."""
    if not plan:
        return None
    by = {}
    for lv in picked_levels:
        by[lv] = by.get(lv, 0) + 1
    out = {**plan, "levels": [{**row, "picked": by.get(row["level"], 0)} for row in plan["levels"]],
           "cantrips_picked": by.get(0, 0),
           "spells_picked": sum(n for lv, n in by.items() if lv and lv not in plan["arcanum"])}
    shown = {row["level"] for row in plan["levels"]}
    out["too_high"] = sum(n for lv, n in by.items() if lv and lv not in shown)
    return out
