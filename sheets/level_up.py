"""Level Up: takes a character from one level to the next.

The change is worked out on a copy of the character, and the sheet's own calculations (char_view) are
run on both, so the summary is exactly what the sheet will show afterwards. The same code makes the
summary and saves it; nothing is saved until the player confirms.
"""
import json
import re

from flask import request

ASI = "Ability Score Improvement"
# 2014 classes that choose their subclass before level 3.
EARLY_SUBCLASS = {"cleric": 1, "sorcerer": 1, "warlock": 1, "druid": 2, "wizard": 2}
FEAT_CATEGORY = {"EB": "Epic Boon", "FS": "Fighting Style", "FS:P": "Fighting Style", "FS:R": "Fighting Style",
                 "G": "General", "O": "Origin"}
PLACEHOLDER = re.compile(r"^(subclass feature|.+ feature|.+ subclass)$", re.I)
SHORT = {"str": "strength", "dex": "dexterity", "con": "constitution",
         "int": "intelligence", "wis": "wisdom", "cha": "charisma"}


class Refused(Exception):
    pass


def feat_ability(raw):
    """What a feat adds to an ability score: {"from": [ability keys], "amount": 1, "max": 20}, or None."""
    try:
        options = json.loads(raw or "{}").get("ability") or []
    except ValueError:
        return None
    for opt in options:
        if not isinstance(opt, dict) or opt.get("hidden"):
            continue
        choose = opt.get("choose")
        top = int(opt.get("max") or 20)
        if isinstance(choose, dict):
            keys = [SHORT[a] for a in choose.get("from") or [] if a in SHORT]
            if keys:
                return {"from": keys, "amount": int(choose.get("amount") or 1), "max": top}
        fixed = [(SHORT[a], n) for a, n in opt.items() if a in SHORT and isinstance(n, int)]
        if fixed:
            return {"from": [fixed[0][0]], "amount": fixed[0][1], "max": top}
    return None


def register(core):
    app = core.app
    labels = dict(core.ABILITIES)

    def entries_of(c):
        """The character's classes: the first is the one on the sheet's own class fields."""
        extra = core.parse_multiclass(c["multiclass"])
        main = max(1, c["level"] - sum(m["level"] for m in extra))
        return [{"class": c["class_name"] or "", "subclass": c["subclass_name"] or "", "level": main}] + extra

    def subclass_from(info, rules):
        """The class level at which a subclass is chosen."""
        if not info or info["custom"]:
            return 3
        if rules == "2014" and info["name"].lower() in EARLY_SUBCLASS:
            return EARLY_SUBCLASS[info["name"].lower()]
        for f in core.class_block(info, 20, "", rules)["features"]:
            if re.search(r"\bsubclass$", f["name"], re.I):
                return f["level"]
        return 3

    def choices_at(info, level, rules, owner_id):
        """What this class level asks the player to choose."""
        out = []
        if not info:
            return out
        names = [f["name"] for f in core.class_block(info, level, "", rules, owner_id)["features"] if f["level"] == level]
        if ASI in names:
            out.append({"id": "asi", "kind": "asi", "label": ASI})
        for prog in (info.get("raw") or {}).get("featProgression") or []:
            if isinstance(prog.get("progression"), dict) and str(level) in prog["progression"]:
                cat = next((FEAT_CATEGORY[k] for k in prog.get("category") or [] if k in FEAT_CATEGORY), "")
                out.append({"id": f"feat:{prog.get('name')}", "kind": "feat", "label": prog.get("name") or "Feat", "category": cat})
        if "Expertise" in names:
            out.append({"id": "expertise", "kind": "expertise", "label": "Expertise", "count": 2})
        return out

    def feat_row(feat_id):
        row = core.get_dnd().execute("SELECT id, name, raw_json FROM feats WHERE id = ?", (feat_id,)).fetchone() \
            if isinstance(feat_id, int) and core.feats_available() else None
        if not row:
            raise Refused("That feat is not in the database.")
        return row

    def table_cells(info, level):
        """The class table's own columns (Sneak Attack, Rages, Ki Points) at a level; the spell columns are shown apart."""
        out = {}
        for group in ((info or {}).get("raw") or {}).get("classTableGroups") or []:
            rows = group.get("rows")
            if not rows or not 1 <= level <= len(rows):
                continue
            for label, cell in zip(group.get("colLabels") or [], rows[level - 1]):
                label = core.strip_tags(label)
                if re.search(r"spell|cantrip|slot", label, re.I):
                    continue
                if isinstance(cell, dict):
                    if cell.get("type") == "dice":
                        cell = " + ".join(f"{d.get('number', 1)}d{d.get('faces')}" for d in cell.get("toRoll") or [])
                    elif cell.get("type") in ("bonus", "bonusSpeed"):
                        cell = f"+{cell.get('value')}" + (" ft." if cell["type"] == "bonusSpeed" else "")
                    else:
                        cell = cell.get("value", "")
                out[label] = core.strip_tags(cell)
        return out

    def work_out(c, p):
        """The levelled copy of the character, and everything about it to show. Raises Refused."""
        rules = core.norm_rules(c["ruleset"])
        owner = c["owner_user_id"]
        if c["level"] >= 20:
            raise Refused("This character is already level 20, the highest level.")
        entries = entries_of(c)
        name = str(p.get("class") or "").strip()
        i = next((n for n, e in enumerate(entries) if e["class"].casefold() == name.casefold()), None)
        info = core.class_info(name, rules, owner)
        if i is None:
            if not info:
                raise Refused("Choose a class to gain the level in.")
            entries.append({"class": info["name"], "subclass": "", "level": 0})
            i = len(entries) - 1
        entry = entries[i]
        is_new = entry["level"] == 0
        entry["level"] += 1
        old = core.char_view(c)

        # Subclass
        from_level = subclass_from(info, rules)
        sub_open = bool(info) and not entry["subclass"] and entry["level"] >= from_level
        sub = str(p.get("subclass") or "").strip()[:80]
        if sub and sub_open:
            if not core.subclass_row(info["name"], sub, rules) and not core.find_custom("subclass", sub, owner, parent=info["name"]):
                raise Refused(f"{sub} is not a subclass of {info['name']}.")
            entry["subclass"] = sub

        # Choices: ability scores, feats, Expertise
        choices = choices_at(info, entry["level"], rules, owner)
        given = p.get("choices") if isinstance(p.get("choices"), dict) else {}
        scores = {k: (c[k] if c[k] is not None else 10) for k in labels}
        feats = [f for f in core._json_list(c["feats"]) if isinstance(f, dict)]
        had = {str(f.get("name") or "").casefold() for f in core.feats_for_view(c)}
        new_feats, expertise, open_choices = [], core._json_list(c["skill_expertise"]), []

        def raise_score(key, amount, top=20):
            if key not in labels:
                raise Refused("Choose an ability score.")
            if scores[key] + amount > max(top, scores[key]):
                raise Refused(f"{labels[key]} cannot go above {top} this way.")
            scores[key] += amount

        new_expertise = []
        for ch in choices:
            pick = given.get(ch["id"]) if isinstance(given.get(ch["id"]), dict) else {}
            if ch["kind"] == "expertise":
                known = set(core._json_list(c["skill_profs"]))
                picks = list(dict.fromkeys(str(s) for s in pick.get("skills") or []))
                if len(picks) > ch["count"] or any(s not in known or s in expertise for s in picks):
                    raise Refused(f"Choose up to {ch['count']} skills you are proficient in, without Expertise yet.")
                new_expertise += picks
                if len(picks) < ch["count"]:
                    open_choices.append(f"{ch['label']}: {len(picks)} of {ch['count']} skills chosen")
            elif pick.get("feat_id") is not None:
                row = feat_row(pick["feat_id"])
                gives = feat_ability(row["raw_json"])
                if gives:
                    key = gives["from"][0] if len(gives["from"]) == 1 else pick.get("ability")
                    if key:
                        if key not in gives["from"]:
                            raise Refused(f"{row['name']} cannot raise that ability score.")
                        raise_score(key, gives["amount"], gives["max"])
                    else:
                        open_choices.append(f"{row['name']}: the ability score it raises")
                feats.append({"uid": core._new_uid(), "feat_id": row["id"], "name": row["name"]})
                new_feats.append(row["name"])
            elif ch["kind"] == "asi" and isinstance(pick.get("scores"), dict) and any(pick["scores"].values()):
                inc = pick["scores"]
                if any(k not in labels or type(n) is not int or n not in (0, 1, 2) for k, n in inc.items()) or sum(inc.values()) > 2:
                    raise Refused("Add 2 to one ability score, or 1 to two of them.")
                for key, n in inc.items():
                    if n:
                        raise_score(key, n)
                if sum(inc.values()) < 2:
                    open_choices.append("1 more ability score point")
            else:
                open_choices.append(ch["label"])
        expertise = expertise + new_expertise

        # Spells picked now
        known_ids = [int(x) for x in core._json_list(c["spells_selected"]) if str(x).isdigit()]
        want = [x for x in p.get("spells") or [] if type(x) is int and x not in known_ids][:40] if isinstance(p.get("spells"), list) else []
        found = {r["id"]: r["name"] for r in core.get_dnd().execute(
            f"SELECT id, name FROM spells WHERE id IN ({','.join('?' for _ in want) or 'NULL'})", want)}
        want = [x for x in dict.fromkeys(want) if x in found]

        new = dict(c)
        new.update({
            "level": c["level"] + 1, "subclass_name": entries[0]["subclass"], "multiclass": json.dumps(entries[1:]),
            **scores, "feats": json.dumps(feats), "skill_expertise": json.dumps(expertise),
            "spells_selected": json.dumps(known_ids + want),
        })
        now = core.char_view(new)

        # Hit Points
        con0, con1 = int(old["mods"]["constitution"]), int(now["mods"]["constitution"])
        die = now["hit_die_faces"] if i == 0 else (info["hit_die"] if info else 8)
        hp = p.get("hp") if isinstance(p.get("hp"), dict) else {}
        roll = die // 2 + 1
        if hp.get("mode") == "roll":
            roll = hp.get("roll")
            if type(roll) is not int or not 1 <= roll <= die:
                raise Refused(f"The Hit Point Die roll must be from 1 to {die}.")
        gain = max(1, roll + con1)
        parts = [f"{roll} ({'rolled' if hp.get('mode') == 'roll' else 'average'} d{die}) {con1:+d} Constitution" + (" (at least 1)" if roll + con1 < 1 else "")]
        if con1 != con0:
            gain += (con1 - con0) * c["level"]
            parts.append(f"{(con1 - con0) * c['level']:+d} for your earlier levels, from the higher Constitution")
        if "tough" in had:
            gain += 2
            parts.append("+2 Tough")
        elif any(f.casefold() == "tough" for f in new_feats):
            gain += 2 * new["level"]
            parts.append(f"+{2 * new['level']} Tough")
        if any(t["name"] == "Dwarven Toughness" for t in now["traits"]):
            gain += 1
            parts.append("+1 Dwarven Toughness")
        block = now["class_blocks"][i]
        if any(f["name"] == "Draconic Resilience" for f in block["subclass_features"]):
            before = i < len(old["class_blocks"]) and any(f["name"] == "Draconic Resilience" for f in old["class_blocks"][i]["subclass_features"])
            more = 1 if before else entry["level"]
            gain += more
            parts.append(f"+{more} Draconic Resilience")
        if c["hp_max"] is not None:
            new["hp_max"] = c["hp_max"] + gain
            hp_note = ", ".join(parts)
        else:
            new["hp_max"] = now["suggested_hp"]
            hp_note = "The sheet had no maximum, so this is the average for the class and level."
        # At 0 HP the character is down: a higher maximum does not wake them up.
        if c["hp_current"]:
            new["hp_current"] = min(new["hp_max"], c["hp_current"] + max(0, new["hp_max"] - (c["hp_max"] or c["hp_current"])))

        # Spent Pact slots stay spent, even when the slots become a higher level.
        used = {s["key"]: s["used"] for s in old["spell_slots"] if s["used"]}
        pact = lambda v: next((s for s in v["spell_slots"] if s["label"] == "Pact"), None)
        if pact(old) and pact(now):
            spent = used.pop(pact(old)["key"], 0)
            if spent:
                used[pact(now)["key"]] = spent
        new["spell_slots_used"] = json.dumps(used)

        return new, {
            "class": block["class"], "class_level": entry["level"], "is_new_class": is_new, "level": new["level"],
            "die": die, "average": die // 2 + 1, "con": con1, "roll": roll, "choices": choices,
            "subclass": {"open": bool(info) and (sub_open), "chosen": entry["subclass"], "from": from_level},
            "summary": summary(c, new, old, now, i, info, is_new, hp_note, open_choices + (["Subclass"] if sub_open and not entry["subclass"] else []),
                               new_feats, new_expertise, [found[x] for x in want]),
        }

    def summary(c, new, old, now, i, info, is_new, hp_note, open_choices, new_feats, new_expertise, new_spells):
        """[{title, rows: [{label, from, to, note}]}], the new features and what is left to do."""
        groups = []

        def group(title, rows, compact=False):
            rows = [r for r in rows if r and str(r["from"]) != str(r["to"])]
            if rows:
                groups.append({"title": title, "rows": rows, "compact": compact})

        def row(label, a, b, note=""):
            return {"label": label, "from": "none" if a is None else a, "to": "none" if b is None else b, "note": note}

        # A number set by hand goes back to automatic once the value under it changes.
        def by_hand(key):
            return "the number set by hand is replaced" if key in old["ov_values"] and key not in now["ov_values"] else ""

        classes = lambda v: " / ".join(f"{b['class']} {b['level']}" + (f" ({b['subclass']})" if b["subclass"] else "") for b in v["class_blocks"])
        dice = lambda v: " + ".join(f"{p['left']}/{p['total']} d{p['die']}" for p in v["hit_pools"])
        group("Level and Hit Points", [
            row("Level", c["level"], new["level"]),
            row("Class", classes(old), classes(now)),
            row("Maximum HP", c["hp_max"], new["hp_max"], hp_note),
            row("Current HP", c["hp_current"], new["hp_current"]),
            row("Hit Point Dice", dice(old), dice(now)),
            row("Proficiency Bonus", f"{old['pb']:+d}", f"{now['pb']:+d}", by_hand("pb")),
        ])
        group("Ability scores", [
            row(lbl, f"{old['scores'][k]} ({old['mods'][k]})", f"{now['scores'][k]} ({now['mods'][k]})", by_hand(f"mod:{k}"))
            for k, lbl in core.ABILITIES])
        group("Combat", [
            row("Armor Class", old["ac"]["total"], now["ac"]["total"], now["ac"]["text"]) if old["ac"]["auto"] else None,
            row("Initiative", old["initiative"], now["initiative"], by_hand("initiative")),
            row("Speed", old["speed_text"], now["speed_text"]),
        ])

        # Spellcasting
        cast0 = {k["class"]: k for k in old["casting"]}
        rows = []
        for k in now["casting"]:
            was = cast0.get(k["class"])
            pre = f"{k['class']}: " if len(now["casting"]) > 1 else ""
            lim, lim0 = k["limits"], (was or {}).get("limits") or {}
            rows += [
                row(f"{pre}Spell save DC", was and was["dc"], k["dc"]),
                row(f"{pre}Spell attack", was and core.fmt_mod(was["atk"]), core.fmt_mod(k["atk"])),
                row(f"{pre}Cantrips", lim0.get("cantrips"), lim.get("cantrips")),
                row(f"{pre}{lim.get('word') or 'Prepared'} spells", lim0.get("spells"), lim.get("spells")),
                row(f"{pre}Spells in the spellbook", lim0.get("book"), lim.get("book")),
                row(f"{pre}Highest spell level", (was or {}).get("max_level"), k["max_level"]),
            ]
        slot_name = lambda s: f"{core.autocalc.ordinal(s['level'])}-level {'Pact ' if s['label'] == 'Pact' else ''}slots"
        slots0 = {slot_name(s): s["count"] for s in old["spell_slots"]}
        slots1 = {slot_name(s): s["count"] for s in now["spell_slots"]}
        rows += [row(n, slots0.get(n, 0), slots1.get(n, 0)) for n in list(dict.fromkeys([*slots0, *slots1]))]
        dmg = {s["id"]: s["damage_dice"] for s in old["known_spells"] if s["level"] == 0 and s["damage_dice"]}
        rows += [row(f"{s['name']} damage", dmg[s["id"]], s["damage_dice"]) for s in now["known_spells"] if s["id"] in dmg]
        group("Spellcasting", rows)

        level1 = now["class_blocks"][i]["level"]
        cells0 = table_cells(info, level1 - 1) if not is_new else {}
        cells1 = table_cells(info, level1)
        blank = lambda v: "none" if v in ("", "0", "—", None) else v
        group(f"{now['class_blocks'][i]['class']} class table", [row(n, blank(cells0.get(n)), blank(v)) for n, v in cells1.items()])

        group("Saving throws", [row(n, old["saves"][n], v, by_hand(f"save:{n}")) for n, v in now["saves"].items()], True)
        group("Skills", [row(n, old["skills"][n]["mod"], s["mod"], by_hand(f"skill:{n}")) for n, s in now["skills"].items()]
              + [row(f"Passive {n}", old["passives"][n], v, by_hand(f"passive:{n}")) for n, v in now["passives"].items()], True)

        have = {f["auto_key"] for b in old["class_blocks"] for part in ("features", "subclass_features") for f in b[part]}
        fresh = [{"name": f["name"], "from": b["subclass"] if part == "subclass_features" else b["class"],
                  "level": f["level"], "description": f["description"] or ""}
                 for b in now["class_blocks"] for part in ("features", "subclass_features") for f in b[part]
                 if f["auto_key"] not in have and not (PLACEHOLDER.match(f["name"]) and b["subclass"])
                 and not (f["name"] == ASI and not f["description"])]
        fresh += [{"name": str(s["spell_name"]).title(), "from": c["species_name"], "level": s["gain_level"],
                   "description": "A spell from your species, now on your sheet."}
                  for s in now["species_spells"] if s["gain_level"] == new["level"]]

        added = [{"label": "Feat", "names": new_feats}, {"label": "Expertise", "names": new_expertise}, {"label": "Spells", "names": new_spells}]
        notes = []
        if is_new and info and info.get("mc_profs"):
            notes.append(f"{info['name']} as a further class gives: {info['mc_profs']}. Add these with Edit.")
        notes += [w for w in now["mc_warnings"] if w not in old["mc_warnings"]]
        if new_feats:
            notes.append("Only a feat's ability score increase and Tough's Hit Points are applied. Add its other benefits (proficiencies, spells) yourself.")
        return {"groups": groups, "features": fresh, "added": [a for a in added if a["names"]], "open": open_choices, "notes": notes}

    @app.route("/character/<int:char_id>/level-up", methods=["GET", "POST"])
    @core.login_required
    def character_level_up(char_id):
        c = core.load_character_or_403(char_id)
        rules = core.norm_rules(c["ruleset"])
        if request.method == "GET":
            have = entries_of(c)
            taken = {e["class"].casefold() for e in have}
            names = [r["name"] for r in core.canonical_classes()] + \
                    [r["name"] for r in core.custom_list(c["owner_user_id"]) if r["kind"] == "class"]
            v = core.char_view(c)
            return {
                "name": c["name"], "level": c["level"], "ruleset": rules, "classes": have,
                "others": sorted({n for n in names if n.casefold() not in taken}, key=str.lower),
                "abilities": [{"key": k, "label": lbl, "score": v["scores"][k]} for k, lbl in core.ABILITIES],
                "skills": [s for s, info in v["skills"].items() if info["prof"] and not info["expertise"]],
                "spells": sorted({int(x) for x in core._json_list(c["spells_selected"]) if str(x).isdigit()}),
            }
        p = request.get_json(silent=True)
        if not isinstance(p, dict):
            return {"error": "Expected a JSON object."}, 400
        if p.get("level") != c["level"]:
            return {"error": "This character's level changed meanwhile. Close this and open Level Up again."}, 409
        try:
            new, out = work_out(c, p)
        except Refused as err:
            return {"error": str(err)}, 400
        if p.get("confirm") is not True:
            return out
        fields = ("level", "subclass_name", "multiclass", *labels, "hp_max", "hp_current", "feats",
                  "skill_expertise", "spells_selected", "spell_slots_used")
        core.get_chars().execute(f"UPDATE characters SET {', '.join(f'{f} = ?' for f in fields)} WHERE id = ?",
                                 (*(new[f] for f in fields), char_id))
        core.get_chars().commit()
        return {"ok": True, "level": new["level"], "class": out["class"], "class_level": out["class_level"]}

    @app.get("/api/feats/<int:feat_id>/ability")
    @core.login_required
    def api_feat_ability(feat_id):
        try:
            gives = feat_ability(feat_row(feat_id)["raw_json"])
        except Refused as err:
            return {"error": str(err)}, 404
        return {"ability": {**gives, "from": [{"key": k, "label": labels[k]} for k in gives["from"]]} if gives else None}
