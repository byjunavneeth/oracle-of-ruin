"""5e-bits "5e-database", SRD 5.1 (2014 rules): src/2014/en/5e-SRD-*.json
https://github.com/5e-bits/5e-database
"""
import re

from .common import PRIMARY, TIEFLING_2014, class_facts, cr, feature_levels, signed, spell_facts, text

NAME = "5e-bits, SRD 5.1 (2014 rules)"
RULES = "2014"
FILES = ["Backgrounds", "Classes", "Conditions", "Equipment", "Feats", "Features", "Languages", "Levels", "Magic-Items",
         "Monsters", "Races", "Rule-Sections", "Skills", "Spells", "Subclasses", "Subraces", "Traits"]
DOWNLOAD = ("https://raw.githubusercontent.com/5e-bits/5e-database/main/src/2014/en/", [f"5e-SRD-{f}.json" for f in FILES])

SUBCLASS = {"Berserker": "Path of the Berserker", "Lore": "College of Lore", "Life": "Life Domain", "Land": "Circle of the Land",
            "Open Hand": "Way of the Open Hand", "Devotion": "Oath of Devotion", "Draconic": "Draconic Bloodline",
            "Fiend": "The Fiend", "Evocation": "School of Evocation"}
# Marked in the files as every Cleric's, but it belongs to the Life Domain.
BELONGS = {"Supreme Healing": "life"}
OPTION_KINDS = ("Eldritch Invocation", "Metamagic", "Fighting Style", "Pact")


def find(files):
    """The folder with these files, or None."""
    for folder in files.folders_with("5e-SRD-Spells.json", "5e-SRD-Classes.json"):
        first = files.json(folder + "5e-SRD-Classes.json")[0]
        if f"/api/{RULES}/" in str(first.get("url", "")):
            return folder
    return None


def convert(files, folder):
    have = set(files.names)
    get = lambda f: files.json(f"{folder}5e-SRD-{f}.json") if f"{folder}5e-SRD-{f}.json" in have else []
    features = get("Features")
    for f in features:
        if f["name"] in BELONGS and not f.get("subclass"):
            f["subclass"] = {"index": BELONGS[f["name"]]}
    return {
        "srd": RULES,
        "spells": [spell(s) for s in get("Spells")],
        "classes": classes(get("Classes"), get("Levels"), features),
        "subclasses": subclasses(get("Subclasses"), features),
        "monsters": [monster(m) for m in get("Monsters")],
        "items": [equipment(e) for e in get("Equipment")] + [magic_item(e) for e in get("Magic-Items") if not e.get("variants")],
        "feats": [{"name": f["name"], "description": text(f["desc"]),
                   "prerequisite": ", ".join(f"{p['ability_score']['name'].title()} {p['minimum_score']}" for p in f.get("prerequisites") or [] if p.get("ability_score"))}
                  for f in get("Feats")],
        "backgrounds": [background(b) for b in get("Backgrounds")],
        "species": species(get("Races"), get("Subraces"), get("Traits")),
        "rules": ([{"name": c["name"], "category": "Condition", "description": condition(c)} for c in get("Conditions")]
                  + [{"name": s["name"], "category": "Skill", "description": text(s["desc"])} for s in get("Skills")]
                  + [{"name": s["name"], "category": "Rule", "description": re.sub(r"^#+[^\n]*\n+", "", s["desc"])} for s in get("Rule-Sections")]),
        "options": options(features),
        "languages": [{"name": e["name"], "subtitle": f"{e['type']} language",
                       "fields": {"Typical speakers": ", ".join(e.get("typical_speakers") or []), "Script": e.get("script")},
                       "description": text(e.get("desc"))} for e in get("Languages")],
    }


def spell(s):
    desc, higher = text(s["desc"]), text(s.get("higher_level"))
    material = f" ({s['material'].rstrip('.')})" if s.get("material") else ""
    out = {"name": s["name"], "level": s["level"], "school": s["school"]["name"], "casting_time": s["casting_time"], "range": s["range"],
           "components": ", ".join(s["components"]) + material, "duration": s["duration"], "concentration": s["concentration"],
           "ritual": s["ritual"], "description": desc, "higher_levels": higher, "classes": [c["name"] for c in s.get("classes") or []],
           **spell_facts(desc)}
    hurt = s.get("damage")
    hurt = hurt if isinstance(hurt, list) else [hurt] if hurt else []
    if hurt:
        levels = hurt[0].get("damage_at_character_level") or hurt[0].get("damage_at_slot_level") or {}
        if levels:
            first = min(levels, key=int)
            out["damage"] = levels[first]
            if hurt[0].get("damage_at_character_level"):
                out["cantrip_damage"] = levels
        out["damage_types"] = [h["damage_type"]["name"] for h in hurt if h.get("damage_type")]
    if s.get("attack_type"):
        out["attack"] = s["attack_type"]
    if s.get("heal_at_slot_level"):
        out["healing"] = True
    if s.get("dc"):
        out["saves"] = [s["dc"]["dc_type"]["index"]]
    if s.get("area_of_effect") and (out.get("area") or {}).get("shape") != "wall":
        out["area"] = {"shape": s["area_of_effect"]["type"], "size": s["area_of_effect"]["size"]}
    return out


def per_level(levels, pick):
    """20 values, from the level records in order."""
    return [pick(lv) for lv in levels]


def classes(rows, levels, features):
    out = []
    for c in rows:
        name = c["name"]
        lv = sorted((x for x in levels if x["class"]["index"] == c["index"] and not x.get("subclass")), key=lambda x: x["level"])
        own = [{"name": f["name"].split(": ")[0] if f["name"].startswith("Spellcasting:") else f["name"], "level": f["level"], "description": text(f["desc"])}
               for f in features if f["class"]["index"] == c["index"] and not f.get("subclass") and not is_option(f)]
        entry = {"name": name, "hit_die": c["hit_die"], "saves": [s["index"] for s in c["saving_throws"]],
                 "primary": PRIMARY.get(c["index"], []), **class_facts(name, RULES),
                 "multiclass_proficiencies": ", ".join(p["name"] for p in (c.get("multi_classing") or {}).get("proficiencies") or []),
                 "features": feature_levels(name, own, RULES), "table": table(c["index"], lv)}
        casts = [x.get("spellcasting") or {} for x in lv]
        if any(x.get("cantrips_known") for x in casts):
            entry["cantrips"] = [x.get("cantrips_known") or 0 for x in casts]
        if any(x.get("spells_known") for x in casts):
            entry["known"] = [x.get("spells_known") or 0 for x in casts]
        out.append(entry)
    return out


def table(index, lv):
    """The class's own columns of its table."""
    spec = lambda key: [(x.get("class_specific") or {}).get(key) for x in lv]
    die = lambda v: f"{v['dice_count']}d{v['dice_value']}" if v else "–"
    cols = {"rogue": [("Sneak Attack", [die(v) for v in spec("sneak_attack")])],
            "monk": [("Martial Arts", [die(v) for v in spec("martial_arts")]), ("Ki Points", spec("ki_points")),
                     ("Unarmored Movement", [f"+{v} ft." if v else "–" for v in spec("unarmored_movement")])],
            "barbarian": [("Rages", ["Unlimited" if (v or 0) > 20 else v for v in spec("rage_count")]), ("Rage Damage", [f"+{v}" for v in spec("rage_damage_bonus")])],
            "bard": [("Bardic Inspiration", [f"d{v}" if v else "–" for v in spec("bardic_inspiration_die")])],
            "sorcerer": [("Sorcery Points", spec("sorcery_points"))],
            "warlock": [("Invocations Known", spec("invocations_known"))]}
    return [{"label": label, "values": [v if v else "–" for v in values]} for label, values in cols.get(index, [])]


def is_option(f):
    """One choice out of a feature's list (an invocation, a Fighting Style) rather than a feature every member gets."""
    return f["name"].startswith(tuple(f"{k}: " for k in OPTION_KINDS)) or bool(f.get("parent")) or \
        f["name"].startswith(("Dragon Ancestor: ", "Circle of the Land: ", "Hunter's Prey: ", "Defensive Tactics: ", "Multiattack: ", "Superior Hunter's Defense: "))


def options(features):
    out = {}
    for f in features:
        if not is_option(f):
            continue
        kind, _, name = f["name"].partition(": ")
        if not name:
            kind, name = (f.get("parent") or {}).get("name", "") if isinstance(f.get("parent"), dict) else "Class option", f["name"]
        need = ", ".join(x for x in (f"Level {p['level']}" if p.get("level") else "" for p in f.get("prerequisites") or []) if x)
        row = out.setdefault((kind, name), {"name": name if kind != "Circle of the Land" else f"Circle of the Land: {name}", "subtitle": kind,
                                            "fields": {"Class": f["class"]["name"], "Prerequisite": need}, "description": text(f["desc"])})
        if f["class"]["name"] not in row["fields"]["Class"]:
            row["fields"]["Class"] += f", {f['class']['name']}"
    return list(out.values())


def subclasses(rows, features):
    return [{"name": SUBCLASS.get(s["name"], s["name"]), "short_name": s["name"], "class": s["class"]["name"], "description": text(s["desc"]),
             "features": [{"name": f["name"], "level": f["level"], "description": text(f["desc"])}
                          for f in features if (f.get("subclass") or {}).get("index") == s["index"] and not is_option(f)]} for s in rows]


def usage(u):
    if not u:
        return ""
    if u["type"] == "per day":
        lair = f", or {u['times_in_lair']}/Day in Lair" if u.get("times_in_lair") else ""
        return f" ({u['times']}/Day{lair})"
    if u["type"] == "recharge on roll":
        return f" (Recharge {u['min_value']}{'–6' if u['min_value'] < 6 else ''})"
    if u["type"] == "recharge after rest":
        return f" (Recharges after a {' or '.join(r.title() for r in u.get('rest_types') or [])} Rest)"
    return ""


def blocks(rows):
    out = []
    for a in rows or []:
        name = a["name"] + ("" if "(" in a["name"] else usage(a.get("usage")))
        out.append({"name": name, "description": text(a.get("desc"))})
    return out


def speed(d):
    order = ("walk", "burrow", "climb", "fly", "swim")
    parts = [f"{d[k]}" if k == "walk" else f"{k} {d[k]}" for k in order if d.get(k)]
    out = ", ".join(parts) or "0 ft."
    return out + (" (hover)" if d.get("hover") else "")


def senses(d):
    return ", ".join(f"{k.replace('_', ' ').capitalize()} {v}" for k, v in (d or {}).items() if k != "passive_perception")


def armor_class(rows):
    out = []
    for a in rows if isinstance(rows, list) else []:
        note = {"natural": "natural armor", "armor": ", ".join(x["name"].lower() for x in a.get("armor") or []),
                "spell": (a.get("spell") or {}).get("name", "").lower(), "condition": f"while {(a.get('condition') or {}).get('name', '').lower()}"}.get(a.get("type"), "")
        out.append(f"{a['value']}" + (f" ({note})" if note else ""))
    return ", ".join(out)


def monster(m):
    saves, skills = {}, {}
    for p in m.get("proficiencies") or []:
        name = p["proficiency"]["name"]
        if name.startswith("Saving Throw: "):
            saves[name[14:].lower()] = signed(p["value"])
        elif name.startswith("Skill: "):
            skills[name[7:]] = signed(p["value"])
    abilities = {k: m[k] for k in ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")}
    return {"name": m["name"], "size": m["size"], "type": m["type"], "subtype": m.get("subtype"), "alignment": m.get("alignment"),
            "cr": cr(m["challenge_rating"]), "ac": armor_class(m["armor_class"]), "hp": m["hit_points"], "hit_dice": m.get("hit_points_roll") or m.get("hit_dice"),
            "speed": speed(m["speed"]), "abilities": abilities, "saves": saves, "skills": skills,
            "vulnerabilities": "; ".join(m.get("damage_vulnerabilities") or []), "resistances": "; ".join(m.get("damage_resistances") or []),
            "immunities": "; ".join(m.get("damage_immunities") or []),
            "condition_immunities": [c["name"] for c in m.get("condition_immunities") or []], "senses": senses(m.get("senses")),
            "passive_perception": (m.get("senses") or {}).get("passive_perception"), "languages": m.get("languages") or "None",
            "traits": blocks(m.get("special_abilities")), "actions": blocks(m.get("actions")), "reactions": blocks(m.get("reactions")),
            "legendary_actions": blocks(m.get("legendary_actions")), "description": text(m.get("desc"))}


def cost(e):
    c = e.get("cost") or {}
    return f"{c['quantity']} {c['unit']}" if c.get("quantity") else ""


def equipment(e):
    out = {"name": e["name"], "value": cost(e), "weight": e.get("weight"), "description": text(e.get("desc")), "rarity": "none"}
    cat = e["equipment_category"]["index"]
    if cat == "weapon":
        out.update(type="weapon", category=e["weapon_category"], ranged=e["weapon_range"] == "Ranged",
                   properties=[p["name"] for p in e.get("properties") or [] if p["index"] != "monk"])
        if e.get("damage"):
            out.update(damage=e["damage"]["damage_dice"], damage_type=e["damage"]["damage_type"]["name"])
        if e.get("two_handed_damage"):
            out["versatile_damage"] = e["two_handed_damage"]["damage_dice"]
        far = e.get("throw_range") or (e["range"] if e["weapon_range"] == "Ranged" else None)
        if far and far.get("normal"):
            out["range"] = f"{far['normal']}/{far['long']}" if far.get("long") else str(far["normal"])
    elif cat == "armor":
        out.update(type="armor", armor=e["armor_category"], ac=e["armor_class"]["base"], strength=e.get("str_minimum") or None,
                   stealth_disadvantage=e.get("stealth_disadvantage"))
    else:
        kind = e.get("gear_category") or e.get("tool_category") or e.get("vehicle_category") or e["equipment_category"]
        out["type"] = kind["name"] if isinstance(kind, dict) else str(kind)
        if e.get("contents"):
            out["description"] = "\n".join([out["description"], *(f"- {c['quantity']} × {c['item']['name']}" for c in e["contents"])]).strip()
    return out


def magic_item(e):
    """The first line says what it is: "Weapon (longsword), rare (requires attunement by a paladin)"."""
    lines = list(e["desc"])
    head = lines.pop(0) if lines and re.match(r"(armor|weapon|wondrous|ring|rod|staff|wand|potion|scroll)", lines[0], re.I) else ""
    need = re.search(r"\(requires attunement(?: by ([^)]+))?\)", head, re.I)
    kind = e["equipment_category"]["name"].lower().rstrip("s") if e["equipment_category"]["name"] != "Staffs" else "staff"
    kind = {"wondrous item": "wondrous item", "weapon": "weapon", "armor": "armor"}.get(kind, kind)
    return {"name": e["name"], "type": kind, "rarity": e["rarity"]["name"], "attunement": (f"By {need.group(1)}" if need.group(1) else True) if need else False,
            "description": "\n\n".join(x for x in (f"*{head}*" if head else "", text(lines)) if x), **magic_numbers(e["name"], text(lines))}


def magic_numbers(name, desc):
    """The bonus of a +1 weapon, and what a ring or cloak adds to Armor Class."""
    out = {}
    m = re.search(r"\+([123])\b", name)
    if m:
        out["bonus"] = int(m.group(1))
    m = re.search(r"\+([123]) bonus to (?:AC|Armor Class)\b", desc)
    if m and not re.search(r"(?:reaction|until|for \d+ (?:minute|round|hour)|against ranged)[^.]{0,80}bonus to (?:AC|Armor Class)|bonus to (?:AC|Armor Class) against", desc, re.I):
        out["ac_bonus"] = int(m.group(1))
    return out


def background(b):
    gear = [f"{x['quantity']} × {x['equipment']['name']}" if x["quantity"] > 1 else x["equipment"]["name"] for x in b.get("starting_equipment") or []]
    for o in b.get("starting_equipment_options") or []:
        cat = (o.get("from") or {}).get("equipment_category")
        if cat:
            gear.insert(0, f"one of the {cat['name']}")
    gold = b.get("starting_gold")
    if gold:
        gear.append(f"{gold['quantity']} {gold['unit']}")
    return {"name": b["name"], "skills": [p["name"][7:] for p in b.get("starting_proficiencies") or [] if p["name"].startswith("Skill: ")],
            "tools": [p["name"][6:] for p in b.get("starting_proficiencies") or [] if p["name"].startswith("Tool: ")],
            "languages": f"{b['language_options']['choose']} of your choice" if b.get("language_options") else "",
            "equipment": ", ".join(gear), "feature_name": (b.get("feature") or {}).get("name"), "feature": text((b.get("feature") or {}).get("desc"))}


def bonuses(rows):
    return [f"{x['bonus']:+d} {x['ability_score']['name'].title()}" for x in rows or []]


def species(races, subraces, traits):
    by = {t["index"]: t for t in traits}
    trait = lambda ref: {"name": by[ref["index"]]["name"], "description": text(by[ref["index"]]["desc"])}
    out = []
    for r in races:
        base = [trait(t) for t in r.get("traits") or [] if t["index"] in by]
        about = [{"name": n, "description": r.get(k)} for n, k in (("Age", "age"), ("Alignment", "alignment"), ("Size", "size_description"), ("Languages", "language_desc")) if r.get(k)]
        plus = bonuses(r.get("ability_bonuses"))
        opt = r.get("ability_bonus_options")
        if opt:
            plus.append(f"+1 to {opt['choose']} other abilities of your choice")
        entry = {"name": r["name"], "size": r["size"], "speed": r["speed"], "ability_bonuses": ", ".join(plus), "traits": base + about}
        if r["index"] == "tiefling":
            entry["spells"] = TIEFLING_2014
        out.append(entry)
        # The app picks one species, so a subrace is offered as a whole one, with its parent's traits.
        for s in subraces:
            if s["race"]["index"] == r["index"]:
                name = s["name"] if r["name"].lower() in s["name"].lower() else f"{s['name']} {r['name']}"
                out.append({**entry, "name": name, "description": text(s["desc"]), "ability_bonuses": ", ".join(plus + bonuses(s.get("ability_bonuses"))),
                            "traits": base + [trait(t) for t in s.get("racial_traits") or [] if t["index"] in by] + about})
    return out


def condition(c):
    """Exhaustion lists its levels as "1 - Disadvantage..." lines: made a table, which the sheets read the levels from."""
    lines = text(c["desc"])
    if c["name"] == "Exhaustion":
        lines = re.sub(r"(?:^\d - .+$\n*)+", lambda m: "| Level | Effect |\n" + re.sub(r"^(\d) - (.+)$", r"| \1 | \2 |", re.sub(r"\n+", "\n", m.group()).strip(), flags=re.M) + "\n\n",
                       lines, flags=re.M)
    return lines
