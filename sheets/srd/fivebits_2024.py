"""5e-bits "5e-database", SRD 5.2.1 (2024 rules): src/2024/en/5e-SRD-*.json
https://github.com/5e-bits/5e-database

These files have their own layout, so this converter only shares the parts that are the same with the 2014 one.
"""
import re

from . import fivebits_2014 as base
from .common import cantrip_steps, class_facts, feature_levels, mark_feat_choices, spell_facts, text

# Slips in the files, corrected to what the SRD says.
PRICES = {"Longbow": "50 gp"}

NAME = "5e-bits, SRD 5.2.1 (2024 rules)"
RULES = "2024"
FILES = ["Backgrounds", "Classes", "Conditions", "Equipment", "Feats", "Features", "Languages", "Levels", "Magic-Items", "Monsters",
         "Poisons", "Skills", "Species", "Spells", "Subclasses", "Subspecies", "Traits", "Weapon-Mastery-Properties", "Weapon-Properties"]
DOWNLOAD = ("https://raw.githubusercontent.com/5e-bits/5e-database/main/src/2024/en/", [f"5e-SRD-{f}.json" for f in FILES])


def find(files):
    for folder in files.folders_with("5e-SRD-Spells.json", "5e-SRD-Classes.json"):
        if f"/api/{RULES}/" in str(files.json(folder + "5e-SRD-Classes.json")[0].get("url", "")):
            return folder
    return None


def about(e):
    return text(e.get("description") or e.get("desc"))


def convert(files, folder):
    have = set(files.names)
    get = lambda f: files.json(f"{folder}5e-SRD-{f}.json") if f"{folder}5e-SRD-{f}.json" in have else []
    return {
        "srd": RULES,
        "spells": [spell(s) for s in get("Spells")],
        "classes": classes(get("Classes"), get("Levels"), get("Features")),
        "subclasses": [{"name": s["name"], "class": s["class"]["name"], "description": "\n\n".join(x for x in (s.get("summary"), about(s)) if x),
                        "features": [{"name": re.sub(r"(Spells) Whenever .*$", r"\1", f["name"], flags=re.S), "level": f["level"], "description": about(f)} for f in s.get("features") or []]} for s in get("Subclasses")],
        "monsters": [monster(m) for m in get("Monsters")],
        "items": [equipment(e) for e in get("Equipment")] + [magic_item(e) for e in get("Magic-Items") if not e.get("variants")],
        "feats": [feat(f) for f in get("Feats")],
        "backgrounds": [background(b) for b in get("Backgrounds")],
        "species": species(get("Species"), get("Subspecies"), get("Traits")),
        "rules": ([{"name": c["name"], "category": "Condition", "description": about(c)} for c in get("Conditions")]
                  + [{"name": s["name"], "category": "Skill", "description": about(s)} for s in get("Skills")]
                  + [{"name": s["name"], "category": "Weapon Property", "description": about(s)} for s in get("Weapon-Properties")]
                  + [{"name": s["name"], "category": "Weapon Mastery", "description": about(s)} for s in get("Weapon-Mastery-Properties")]),
        "hazards": [{"name": p["name"], "subtitle": f"{p['type'].title()} poison", "fields": {"Price": f"{p['cost']} GP"}, "description": about(p)} for p in get("Poisons")],
        "languages": [{"name": e["name"], "subtitle": "Rare language" if e.get("is_rare") else "Standard language", "description": e.get("note") or ""} for e in get("Languages")],
    }


def spell(s):
    m = re.match(r"(.+?) Components?: (.+)$", s["range"])  # a few have both in one field
    if m:
        s = {**s, "range": m.group(1), "components": s.get("components") or m.group(2).split(", ")}
    old = {**s, "desc": about(s), "damage": None, "components": s.get("components") or [], "higher_level": None}
    out = base.spell(old)
    desc = about(s)
    higher = text(s.get("higher_level"))
    # the 2024 text keeps its upgrade paragraph at the end: shown apart, as in the SRD
    m = re.search(r"\n*\**(?:Using a Higher-Level Spell Slot|Cantrip Upgrade)\.?\**\.?\s*(.+)$", desc, re.S)
    if m:
        desc, higher = desc[:m.start()], higher or m.group(1)
    out.update(description=desc, higher_levels=higher, **{k: v for k, v in spell_facts(desc).items() if v})
    hurt = s.get("damage")
    if isinstance(hurt, list):
        hurt = hurt[0] if hurt else None
    if hurt:
        levels = hurt.get("damage_at_slot_level") or hurt.get("damage_at_character_level") or {}
        if levels:
            out["damage"] = levels[min(levels, key=int)]
        if hurt.get("damage_type"):
            out["damage_types"] = [hurt["damage_type"]["name"]]
        if s["level"] == 0:
            out["cantrip_damage"] = cantrip_steps(higher) or cantrip_steps(desc)
    return out


def classes(rows, levels, features):
    out = []
    for c in rows:
        lv = sorted((x for x in levels if x["class"]["index"] == c["index"] and not x.get("subclass")), key=lambda x: x["level"])
        by_index = {f["index"]: f for f in features}
        own = []
        for x in lv:  # the level table says when each feature comes, and lists the repeated ones again
            for ref in x.get("features") or []:
                f = by_index.get(ref["index"])
                if f and not f.get("subclass"):
                    own.append({"name": re.sub(r"\s*\((?:level )?\d+\)$", "", f["name"]), "level": x["level"], "description": about(f)})
        listed = {f["name"] for f in own}
        for f in features:
            if f["class"]["index"] == c["index"] and not f.get("subclass") and f["name"] not in listed:
                own.append({"name": f["name"], "level": int(f["level"]["name"].split()[-1]), "description": about(f)})
        prime = c.get("primary_ability") or {}
        keys = [a["index"] for a in prime.get("ability_scores") or []]
        entry = {"name": c["name"], "hit_die": c["hit_die"], "saves": [s["index"] for s in c["saving_throws"]],
                 "primary": [keys] if " or " in str(prime.get("desc")) else [[k] for k in keys], **class_facts(c["name"], RULES),
                 "multiclass_proficiencies": ", ".join(p["name"] for p in (c.get("multi_classing") or {}).get("proficiencies") or []),
                 "features": mark_feat_choices(feature_levels(c["name"], own, RULES)), "table": table(c["index"], lv)}
        casts = [x.get("spellcasting") or {} for x in lv]
        for key, to in (("cantrips_known", "cantrips"), ("prepared_spells", "prepared")):
            if any(x.get(key) for x in casts):
                entry[to] = [x.get(key) or 0 for x in casts]
        out.append(entry)
    return out


def table(index, lv):
    spec = lambda key: [(x.get("class_specific") or {}).get(key) for x in lv]
    die = lambda v: f"{v['dice_count']}d{v['dice_value']}" if isinstance(v, dict) else f"1d{v}" if v else "–"
    cols = {"rogue": [("Sneak Attack", [die(v) for v in spec("sneak_attack")])],
            "monk": [("Martial Arts", [die(v) for v in spec("martial_arts_die")]), ("Focus Points", spec("focus_points")),
                     ("Unarmored Movement", [f"+{v} ft." if v else "–" for v in spec("unarmored_movement_bonus")])],
            "barbarian": [("Rages", spec("rage_count")), ("Rage Damage", [f"+{v}" for v in spec("rage_damage_bonus")]), ("Weapon Mastery", spec("weapon_mastery"))],
            "bard": [("Bardic Die", [f"d{v}" if v else "–" for v in spec("bardic_inspiration_die")])],
            "sorcerer": [("Sorcery Points", spec("sorcery_points"))], "warlock": [("Eldritch Invocations", spec("eldritch_invocations"))],
            "fighter": [("Second Wind", spec("second_wind_uses")), ("Weapon Mastery", spec("weapon_mastery"))]}
    return [{"label": label, "values": [v if v else "–" for v in values]} for label, values in cols.get(index, []) if any(v and v != "–" for v in values)]


def monster(m):
    out = base.monster({**m, "desc": m.get("description") or m.get("desc")})
    out["bonus_actions"] = base.blocks(m.get("bonus_actions"))
    for key, rows in (("actions", m.get("actions")), ("traits", m.get("special_abilities")), ("bonus_actions", m.get("bonus_actions"))):
        for block, src in zip(out[key], rows or []):
            block["description"] = "\n".join(x for x in (block["description"], *spell_list(src.get("spellcasting"))) if x)
    out["gear"] = [f"{g['quantity']} × {g['name']}" if g.get("quantity", 1) > 1 else g["name"] for g in m.get("gear") or [] if isinstance(g, dict) and g.get("name")]
    return out


def spell_list(sc):
    """The spells a 2024 monster can cast, by how often."""
    if not sc:
        return []
    groups = {}
    for s in sc.get("spells") or []:
        u = s.get("usage") or {}
        when = "At will" if u.get("type") == "at will" else f"{u['times']}/day each" if u.get("times") else "At will"
        note = f" ({s['notes']})" if s.get("notes") else ""
        groups.setdefault(when, []).append(s["name"] + note)
    return [f"- {when}: {', '.join(names)}" for when, names in groups.items()]


def equipment(e):
    cats = {c["index"] for c in e.get("equipment_categories") or []}
    out = {"name": e["name"], "value": PRICES.get(e["name"]) or base.cost(e), "weight": e.get("weight"), "description": about(e), "rarity": "none"}
    if "weapons" in cats and e.get("damage"):
        ranged = "ranged-weapons" in cats
        out.update(type="weapon", category="martial" if "martial-weapons" in cats else "simple", ranged=ranged, damage=e["damage"]["damage_dice"],
                   damage_type=e["damage"]["damage_type"]["name"], properties=[p["name"] for p in e.get("properties") or []],
                   mastery=(e.get("mastery") or {}).get("name"))
        if e.get("two_handed_damage"):
            out["versatile_damage"] = e["two_handed_damage"]["damage_dice"]
        far = e.get("throw_range") or (e.get("range") if ranged else None)
        if far and far.get("normal"):
            out["range"] = f"{far['normal']}/{far['long']}" if far.get("long") else str(far["normal"])
    elif e.get("armor_class"):
        kind = next((k for k in ("light", "medium", "heavy") if f"{k}-armor" in cats), "shield")
        out.update(type="armor", armor=kind, ac=e["armor_class"]["base"], strength=e.get("str_minimum") or None, stealth_disadvantage=e.get("stealth_disadvantage"))
    else:
        named = [c["name"] for c in e.get("equipment_categories") or []]
        out["type"] = min(named, key=len) if named else "gear"
        if e.get("contents"):
            out["description"] = "\n".join([out["description"], *(f"- {c['quantity']} × {c['item']['name']}" for c in e["contents"] if c.get("item"))]).strip()
    return out


def magic_item(e):
    lines = about(e).split("\n")
    head = lines.pop(0).strip() if re.match(r"(armor|weapon|wondrous|ring|rod|staff|wand|potion|scroll)\b", lines[0], re.I) and len(lines) > 1 else ""
    body = "\n".join(x.strip() for x in lines).strip()
    cat = e["equipment_category"]["name"].lower()
    kind = "staff" if cat.startswith("sta") else cat[:-1] if cat.endswith("s") else cat
    who = e.get("limited-to") or e.get("limited_to")
    return {"name": e["name"], "type": kind, "rarity": e["rarity"]["name"], "attunement": f"By {who}" if e.get("attunement") and isinstance(who, str) else bool(e.get("attunement")),
            "description": "\n\n".join(x for x in (f"*{head}*" if head else "", body) if x), **base.magic_numbers(e["name"], body)}


def feat(f):
    p = f.get("prerequisites") or {}
    need = [f"Level {p['minimum_level']}+" if p.get("minimum_level") else "", f"{p['feature_named']} feature" if p.get("feature_named") else ""]
    either = []
    for o in (f.get("prerequisite_options") or {}).get("from", {}).get("options", []) if isinstance(f.get("prerequisite_options"), dict) else []:
        if o.get("ability_score"):
            either.append(f"{o['ability_score']['name'].title()} {o.get('minimum_score')}+")
    need.append(" or ".join(either))
    desc = about(f)
    return {"name": f["name"], "category": {"fighting-style": "Fighting Style", "epic-boon": "Epic Boon"}.get(f["type"], f["type"].title()),
            "prerequisite": ", ".join(x for x in need if x), "description": desc, "repeatable": bool(f.get("repeatable")) or "Repeatable." in desc,
            **ability_gain(desc)}


def ability_gain(desc):
    """"Increase your Strength or Dexterity score by 1, to a maximum of 20" as choices."""
    m = re.search(r"Increase (?:your |one )([^.]*?)(?: score)?(?: of your choice)?(?: score)? by 1,? (?:to a maximum of|up to a maximum of) (\d+)", desc)
    if not m:
        return {}
    names = re.findall(r"Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma", m.group(1))
    return {"ability_choices": names or ["str", "dex", "con", "int", "wis", "cha"], "ability_max": int(m.group(2))}


def background(b):
    names = [p["name"] for p in b.get("proficiencies") or []]
    tools = [n[6:] for n in names if n.startswith("Tool: ")]
    for o in b.get("proficiency_choices") or []:
        if o.get("desc"):
            tools.append(re.sub(r"\s*\(see [^)]*\)", "", o["desc"]))
    f = b.get("feat") or {}
    keys = [a["name"].title() for a in b.get("ability_scores") or []]
    return {"name": b["name"], "skills": [n[7:] for n in names if n.startswith("Skill: ")], "tools": tools,
            "ability_scores": f"+2 and +1, or +1 to each, among {', '.join(keys)}" if keys else "",
            "feat": f.get("name", "") + (f" ({f['note']})" if f.get("note") else ""),
            "equipment": " ".join(o.get("desc", "") for o in b.get("equipment_options") or []), "description": about(b)}


def species(rows, subs, traits):
    by = {t["index"]: t for t in traits}
    out = []
    for s in rows:
        own = [{"name": re.sub(r"\s*\(\d+ ft\.\)$", "", by[t["index"]]["name"]), "description": about(by[t["index"]])} for t in s.get("traits") or [] if t["index"] in by]
        kin = [x for x in subs if x["species"]["index"] == s["index"]]
        if kin:  # the kinds to choose from (an ancestry, a lineage), with what each one gives
            lines = []
            for k in kin:
                gives = "; ".join(f"{t['name']}{' (level ' + str(t['level']) + ')' if t.get('level', 1) > 1 else ''}: {about(by[t['index']])}" for t in k.get("traits") or [] if t["index"] in by)
                lines.append(f"- **{k['name'].split(': ')[-1]}.** " + re.sub(r"\s*\n\s*", " ", gives))
            label = kin[0]["name"].split(": ")[0] if ": " in kin[0]["name"] else "Lineage"
            own.append({"name": f"{label} Choices", "description": "Choose one:\n" + "\n".join(lines)})
        size = s.get("size") or "Medium"
        if s.get("size_options"):
            size = "Small or Medium"
        out.append({"name": s["name"], "size": size, "speed": s["speed"], "traits": own, "description": about(s)})
    return out
