"""Open5e's data files (data/v2/wizards-of-the-coast/srd-*): one record per line of a table, tied together by keys.
Both SRDs use this layout; open5e_2014.py and open5e_2024.py say what differs.

Only the two Wizards of the Coast SRD folders are read. Other publishers' books in Open5e have their own licences.
"""
import re

from .common import (PRIMARY, TIEFLING_2014, cantrip_steps, class_facts, cr, feature_levels, mark_feat_choices, signed, spell_facts, title)
from .fivebits_2014 import magic_numbers

FILES = ["Armor", "Background", "BackgroundBenefit", "CharacterClass", "ClassFeature", "ClassFeatureItem", "ConditionDescription", "Creature",
         "CreatureAction", "CreatureTrait", "Document", "Feat", "FeatBenefit", "Item", "MagicItem", "Rule", "RuleSet", "SkillDescription",
         "Species", "SpeciesTrait", "Spell", "SpellCastingOption", "Weapon", "WeaponProperty", "WeaponPropertyAssignment"]
# Slips in the files' feature names.
SPELLING = {"Unarmoed Movement": "Unarmored Movement", "Studdied Attacks": "Studied Attacks", "Magic Cunning": "Magical Cunning"}
ABILITIES = ("strength", "dexterity", "constitution", "intelligence", "wisdom", "charisma")


def download(document):
    return (f"https://raw.githubusercontent.com/open5e/open5e-api/staging/data/v2/wizards-of-the-coast/{document}/", [f"{f}.json" for f in FILES])


def find(files, document):
    for folder in files.folders_with("Spell.json", "Document.json", "CharacterClass.json"):
        if any(d.get("pk") == document for d in files.json(folder + "Document.json")):
            return folder
    return None


def by_parent(rows, key="parent"):
    out = {}
    for r in rows:
        out.setdefault(r[key], []).append(r)
    return out


def tail(pk):
    """'srd-2024_light-hammer' -> 'light hammer'"""
    return str(pk or "").split("_", 1)[-1].replace("-", " ")


class Converter:
    rules = "2024"

    def __init__(self, files, folder):
        self.files, self.folder, self.have = files, folder, set(files.names)

    def rows(self, name):
        path = f"{self.folder}{name}.json"
        return [{"pk": r["pk"], **r["fields"]} for r in self.files.json(path)] if path in self.have else []

    def convert(self):
        return {"srd": self.rules, "spells": self.spells(), "classes": self.classes(), "subclasses": self.subclasses(), "monsters": self.monsters(),
                "items": self.items(), "feats": self.feats(), "backgrounds": self.backgrounds(), "species": self.species(), "rules": self.rule_entries()}

    # ---- spells
    def spells(self):
        levels = by_parent(self.rows("SpellCastingOption"))
        return [self.spell(s, levels.get(s["pk"], [])) for s in self.rows("Spell")]

    def spell(self, s, options):
        time = {"action": "Action", "bonus-action": "Bonus Action", "reaction": "Reaction"}.get(s["casting_time"]) or \
            re.sub(r"^(\d+)([a-z]+)$", r"\1 \2", s["casting_time"])
        if s["casting_time"] == "reaction" and s.get("reaction_condition"):
            time += f", {s['reaction_condition']}"
        parts = [k for k, on in (("V", s["verbal"]), ("S", s["somatic"]), ("M", s["material"])) if on]
        comp = ", ".join(parts) + (f" ({s['material_specified'].strip().rstrip('.')})" if s["material"] and s.get("material_specified") else "")
        higher = s.get("higher_level") or ""
        out = {"name": s["name"], "level": s["level"], "school": tail(s["school"]), "casting_time": time, "range": s["range_text"], "components": comp,
               "duration": s["duration"][:1].upper() + s["duration"][1:], "concentration": s["concentration"], "ritual": s["ritual"], "description": s["desc"],
               "higher_levels": higher, "classes": [tail(c) for c in s.get("classes") or []], **spell_facts(s["desc"])}
        if s.get("damage_roll"):
            if s.get("damage_types") or not out["healing"]:  # a healing spell's dice are not damage
                out["damage"], out["damage_types"] = s["damage_roll"], s.get("damage_types") or []
        if s["level"] == 0 and s.get("damage_roll"):
            steps = {o["type"].rsplit("_", 1)[-1]: o["damage_roll"] for o in options if o["type"].startswith("player_level_") and o.get("damage_roll")}
            out["cantrip_damage"] = {k: v for k, v in steps.items() if k in ("5", "11", "17")} or cantrip_steps(higher or s["desc"])
        if s.get("saving_throw_ability"):
            out["saves"] = [s["saving_throw_ability"]]
        if s.get("shape_type"):
            out["area"] = {"shape": s["shape_type"], "size": s.get("shape_size")}
        return out

    # ---- classes
    COLUMN = "[Column data]"

    def features(self, pk):
        """(features, table columns) of a class or subclass."""
        found, columns = [], {}
        for f in self.class_features.get(pk, []):
            f["name"] = SPELLING.get(f["name"], f["name"])
            kind, items = f.get("feature_type"), sorted(self.feature_levels.get(f["pk"], []), key=lambda i: i["level"])
            values = {i["level"]: i["column_value"] for i in items if i.get("column_value")}
            if values and kind not in ("PROFICIENCY_BONUS",):
                columns[f["name"]] = [re.sub(r"^D(?=\d)", "d", values.get(n, "–")) for n in range(1, 21)]
            if self.COLUMN in f["desc"] or kind in ("SPELL_SLOTS", "PROFICIENCY_BONUS", "STARTING_EQUIPMENT", "PROFICIENCIES", "CORE_TRAITS_TABLE", "CLASS_TABLE_DATA", "CLASS_FEATURE_OPTION_LIST"):
                continue
            at = sorted({i["level"] for i in items})
            for n in at[:1] if values else at:
                found.append({"name": f["name"].replace(" (table)", ""), "level": n, "description": f["desc"]})
        return sorted(found, key=lambda f: f["level"]), columns

    def _load_classes(self):
        if not hasattr(self, "class_features"):
            self.class_features, self.feature_levels = by_parent(self.rows("ClassFeature")), by_parent(self.rows("ClassFeatureItem"))

    def classes(self):
        self._load_classes()
        out = []
        for c in self.rows("CharacterClass"):
            if c.get("subclass_of"):
                continue
            own, columns = self.features(c["pk"])
            if self.rules == "2024":
                own = mark_feat_choices(own)
                for f in own:  # the 2024 SRD calls it "Cleric Subclass"
                    f["name"] = re.sub(r" Subclasses$", " Subclass", f["name"])
            number = lambda col: [int(m.group()) if (m := re.search(r"\d+", str(v))) else 0 for v in col]
            entry = {"name": c["name"], "hit_die": int(str(c["hit_dice"] or "D8").strip("dD")), "saves": c.get("saving_throws") or [],
                     "primary": PRIMARY.get(c["name"].lower(), []), **class_facts(c["name"], self.rules), "features": feature_levels(c["name"], own, self.rules)}
            for names, to in ((("Cantrips Known", "Cantrips"), "cantrips"), (("Prepared Spells",), "prepared"), (("Spells Known",), "known")):
                found = [columns.pop(n) for n in names if n in columns]
                col = max(found, key=lambda c: sum(v != "–" for v in c), default=None)  # one class has the column twice, once with gaps
                if col:
                    entry[to] = number(col)
            if entry.get("prepared"):
                entry.pop("prepared_formula", None)
            entry["table"] = [{"label": n, "values": v} for n, v in columns.items() if n not in ("Spell Slots", "Slot Level") and not re.fullmatch(r"\d\w\w", n)]
            out.append(entry)
        return out

    def subclasses(self):
        self._load_classes()
        names = {c["pk"]: c["name"] for c in self.rows("CharacterClass")}
        return [{"name": c["name"], "class": names.get(c["subclass_of"], ""), "description": c.get("desc") or "", "features": self.features(c["pk"])[0]}
                for c in self.rows("CharacterClass") if c.get("subclass_of")]

    # ---- monsters
    def monsters(self):
        actions, traits = by_parent(self.rows("CreatureAction")), by_parent(self.rows("CreatureTrait"))
        return [self.monster(m, actions.get(m["pk"], []), traits.get(m["pk"], [])) for m in self.rows("Creature")]

    def monster(self, m, actions, traits):
        def blocks(kind):
            rows = sorted((a for a in actions if a["action_type"] == kind), key=lambda a: a.get("order_in_statblock") or 0)
            return [{"name": a["name"] + ("" if "(" in a["name"] else use(a)), "description": a["desc"]} for a in rows]

        def use(a):
            n = a.get("uses_param")
            out = {"PER_DAY": f" ({n}/Day)", "RECHARGE_ON_ROLL": f" (Recharge {n}{'–6' if (n or 6) < 6 else ''})",
                   "RECHARGE_AFTER_REST": " (Recharges after a Short or Long Rest)"}.get(a.get("uses_type"), "")
            return out + (f" (Costs {a['legendary_action_cost']} Actions)" if (a.get("legendary_action_cost") or 1) > 1 else "")

        num = lambda v: f"{v:g}"
        speed = [num(m["walk"]) + " ft." if m.get("walk") else "0 ft."] + [f"{k} {num(m[k])} ft." for k in ("burrow", "climb", "fly", "swim") if m.get(k)]
        senses = [f"{k.capitalize()} {num(m[k + '_range'])} ft." for k in ("blindsight", "darkvision", "tremorsense", "truesight") if m.get(k + "_range")]
        note = m.get("armor_detail")
        mods = {a: (m[f"ability_score_{a}"] - 10) // 2 for a in ABILITIES}
        # the 2024 files list every save; only the ones above the plain modifier are worth a line
        saves = {a: signed(m[f"saving_throw_{a}"]) for a in ABILITIES if m.get(f"saving_throw_{a}") is not None and m[f"saving_throw_{a}"] != mods[a]}
        skills = {title(k[12:].replace("_", " ")): signed(v) for k, v in m.items() if k.startswith("skill_bonus_") and v is not None}
        return {"name": m["name"], "size": tail(m["size"]), "type": tail(m["type"]), "subtype": m.get("subcategory"), "alignment": m.get("alignment"),
                "cr": cr(m["challenge_rating"]), "ac": f"{m['armor_class']}" + (f" ({note})" if note and self.rules == "2014" else ""), "hp": m["hit_points"],
                "hit_dice": (m.get("hit_dice") or "").replace(" ", ""), "speed": ", ".join(speed) + (" (hover)" if m.get("hover") else ""),
                "abilities": {a: m[f"ability_score_{a}"] for a in ABILITIES}, "saves": saves, "skills": skills,
                "vulnerabilities": m.get("damage_vulnerabilities_display"), "resistances": m.get("damage_resistances_display"),
                "immunities": m.get("damage_immunities_display"), "condition_immunities": m.get("condition_immunities_display"),
                "senses": senses, "passive_perception": m.get("passive_perception"), "languages": m.get("languages_desc") or "None",
                "environments": [tail(e) if "_" in str(e) else str(e).replace("-", " ") for e in m.get("environments") or []],
                "traits": [{"name": t["name"], "description": t["desc"]} for t in sorted(traits, key=lambda t: t["name"])],
                "actions": blocks("ACTION"), "bonus_actions": blocks("BONUS_ACTION"), "reactions": blocks("REACTION"), "legendary_actions": blocks("LEGENDARY_ACTION")}

    # ---- items
    def items(self):
        self.weapons = {w["pk"]: w for w in self.rows("Weapon")}
        self.armors = {a["pk"]: a for a in self.rows("Armor")}
        self.props = {p["pk"]: p for p in self.rows("WeaponProperty")}
        self.assigned = by_parent(self.rows("WeaponPropertyAssignment"), "weapon")
        plain = [self.item(i, False) for i in self.rows("Item")]
        return plain + [self.item(i, True) for i in self.rows("MagicItem")]

    def item(self, i, magic):
        kind = tail(i["category"]) if "_" in str(i["category"]) else str(i["category"]).replace("-", " ")
        price = float(i.get("cost") or 0)
        out = {"name": i["name"], "type": kind, "value": price or None, "weight": i.get("weight"), "description": i.get("desc") or "",
               "rarity": (i.get("rarity") or "").replace("-", " ") if magic else "none"}
        if magic:
            out["attunement"] = f"By {i['attunement_detail'].removeprefix('requires attunement by ')}" if i.get("attunement_detail") else bool(i.get("requires_attunement"))
            out.update(magic_numbers(i["name"], out["description"]))
            out["rarity"] = out["rarity"] or "uncommon"
        w, a = self.weapons.get(i.get("weapon")), self.armors.get(i.get("armor"))
        if w:
            given = self.assigned.get(w["pk"], [])
            props = [(self.props.get(p["property"]) or {}).get("name", tail(p["property"])) for p in given]
            mastery = [n for p, n in zip(given, props) if str(p["property"]).endswith("-mastery")]
            detail = {n: p.get("detail") for p, n in zip(given, props)}
            props = [n for n in props if n not in mastery and n != "Range"]
            out.update(type="weapon", category="simple" if w["is_simple"] else "martial", damage=w["damage_dice"], damage_type=w["damage_type"],
                       properties=[p.split(" (")[0] for p in props], mastery=mastery[0] if mastery else None, ranged=bool(w.get("range")) and "Thrown" not in props,
                       versatile_damage=detail.get("Versatile"))
            if w.get("range"):
                out["range"] = f"{w['range']:g}/{w['long_range']:g}" if w.get("long_range") else f"{w['range']:g}"
        elif a or kind == "shield":
            a = a or {"ac_base": 2, "category": "shield"}
            weight_class = "shield" if "shield" in i["name"].lower() or kind == "shield" else "heavy" if not a.get("ac_add_dexmod") else "medium" if a.get("ac_cap_dexmod") else "light"
            out.update(type="armor", armor=weight_class, ac=a.get("ac_base") or 2, strength=a.get("strength_score_required"),
                       stealth_disadvantage=a.get("grants_stealth_disadvantage"))
        return out

    # ---- the rest
    def feats(self):
        from .fivebits_2024 import ability_gain
        parts = by_parent(self.rows("FeatBenefit"))
        out = []
        for f in self.rows("Feat"):
            lines = [f"**{b['name']}.** {b['desc']}" if b.get("name") else f"- {b['desc']}" for b in parts.get(f["pk"], [])]
            desc = "\n".join(x for x in (f["desc"], *lines) if x)
            out.append({"name": f["name"], "category": title((f.get("type") or "").replace("_", " ").lower()) if self.rules == "2024" else "",
                        "prerequisite": f.get("prerequisite") or "", "description": desc, "repeatable": "Repeatable" in desc, **ability_gain(desc)})
        return out

    def backgrounds(self):
        parts = by_parent(self.rows("BackgroundBenefit"))
        out = []
        for b in self.rows("Background"):
            of = {}
            for p in parts.get(b["pk"], []):
                of.setdefault(p["type"], p)
            get = lambda k: (of.get(k) or {}).get("desc", "")
            words = lambda k: re.sub(r",? and ", ", ", get(k))
            scores = get("ability_score")
            out.append({"name": b["name"], "description": b.get("desc") or "", "skills": words("skill_proficiency"), "tools": get("tool_proficiency"),
                        "languages": get("language"), "ability_scores": f"+2 and +1, or +1 to each, among {scores}" if scores else "", "feat": get("feat"),
                        "equipment": get("equipment"), "feature_name": (of.get("feature") or {}).get("name"), "feature": get("feature")})
        return out

    def species(self):
        traits, rows = by_parent(self.rows("SpeciesTrait")), self.rows("Species")
        by = {s["pk"]: s for s in rows}
        out = []
        for s in rows:
            own, parent = traits.get(s["pk"], []), by.get(s.get("subspecies_of"))
            every = (traits.get(parent["pk"], []) if parent else []) + own
            plus, size, speed, shown = [], "Medium", 30, []
            for t in every:
                n, d = t["name"], t["desc"]
                if n == "Ability Score Increase":
                    plus += self.score_bonuses(d)
                elif n == "Speed":
                    speed = int(re.search(r"\d+", d).group()) if re.search(r"\d+", d) else 30
                elif n == "Size" and self.rules == "2024":
                    size = "Small or Medium" if "Small" in d and "Medium" in d else "Small" if "Small" in d else "Medium"
                else:
                    if n == "Size" and re.search(r"size is Small", d):
                        size = "Small"
                    shown.append({"name": n, "description": d})
            name = s["name"]
            if parent and parent["name"].lower() not in name.lower():
                name = f"{name} {parent['name']}"
            entry = {"name": name, "size": size, "speed": speed, "ability_bonuses": ", ".join(plus), "traits": shown, "description": s.get("desc") or ""}
            if self.rules == "2014" and name == "Tiefling":
                entry["spells"] = TIEFLING_2014
            out.append(entry)
        return out

    @staticmethod
    def score_bonuses(d):
        if re.search(r"ability scores each increase by 1", d):
            return [f"+1 {a[:3].title()}" for a in ABILITIES]
        out = [f"+{n} {a[:3].title()}" for a, n in re.findall(r"(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) score increases by (\d)", d)]
        m = re.search(r"(two|one|three) other ability scores of your choice increase by (\d)", d)
        return out + ([f"+{m.group(2)} to {m.group(1)} other abilities of your choice"] if m else [])

    def rule_entries(self):
        name = lambda r: title(r["describes"].replace("-", " "))
        out = [{"name": name(r), "category": "Condition", "description": r["desc"]} for r in self.rows("ConditionDescription")]
        out += [{"name": name(r), "category": "Skill", "description": r["desc"]} for r in self.rows("SkillDescription")]
        sets = {s["pk"]: s["name"] for s in self.rows("RuleSet")}
        seen = set()
        for r in sorted(self.rows("Rule"), key=lambda r: (r["ruleset"], r.get("index") or 0)):
            n = r["name"]
            if r["name"] == "Contents" or not r["desc"].strip():
                continue
            if n.lower() in seen:  # the same heading in two chapters: say which chapter
                n = f"{n} ({sets.get(r['ruleset'], '')})"
            seen.add(n.lower())
            out.append({"name": n, "category": "Rule", "description": r["desc"]})
        return out
