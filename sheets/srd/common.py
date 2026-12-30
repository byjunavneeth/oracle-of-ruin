"""Helpers for the converters: reading a folder or a ZIP, and the few class facts the SRD gives only in prose."""
import json
import os
import re
import zipfile


class Files:
    """The files the DM pointed at: a folder, a ZIP from GitHub, or one file. Only reads."""
    LIMIT = 80_000_000  # one file; the SRD files are at most a few MB

    def __init__(self, path):
        self.path = path
        self.zip = None
        if os.path.isdir(path):
            self.names = []
            for base, dirs, files in os.walk(path):
                dirs[:] = [d for d in dirs if d not in ("node_modules", ".git")]
                self.names += [os.path.relpath(os.path.join(base, f), path).replace("\\", "/") for f in files if f.endswith(".json")]
        elif zipfile.is_zipfile(path):
            self.zip = zipfile.ZipFile(path)
            self.names = [i.filename for i in self.zip.infolist() if i.filename.endswith(".json") and i.file_size < self.LIMIT]
        else:
            self.names = [os.path.basename(path)]
            self.path = os.path.dirname(os.path.abspath(path))
        self.names.sort()

    def json(self, name):
        if self.zip:
            data = self.zip.read(name)
        else:
            full = os.path.join(self.path, *name.split("/"))
            if os.path.getsize(full) > self.LIMIT:
                raise ValueError(f"{name} is too large")
            with open(full, "rb") as fh:
                data = fh.read()
        return json.loads(data.decode("utf-8-sig"))

    def folders_with(self, *files):
        """The folders that hold all of these files; English ones first."""
        have = set(self.names)
        out = [n[:-len(files[0])] for n in self.names if n == files[0] or n.endswith("/" + files[0])]
        out = [d for d in out if all(d + f in have for f in files)]
        return sorted(out, key=lambda d: (not d.endswith("/en/"), d))


def text(v):
    """A description that may be a string or a list of paragraphs. List items and table rows stay together."""
    if not isinstance(v, list):
        return str(v or "")
    out = ""
    for p in map(str, v):
        joined = out and ((re.match(r"\s*[-|*•]", p) and re.match(r"\s*[-|*•]", out.rsplit("\n", 1)[-1])))
        out += ("\n" if joined else "\n\n" if out else "") + p
    return out


def signed(n):
    return f"{int(n):+d}"


def title(s):
    """'potion of healing' -> 'Potion of Healing'"""
    small = {"of", "the", "and", "or", "in", "to", "a", "an", "with", "from"}
    words = str(s or "").split(" ")
    return " ".join(w if i and w.lower() in small else w[:1].upper() + w[1:] for i, w in enumerate(words))


def cr(v):
    n = float(v or 0)
    return {0.125: "1/8", 0.25: "1/4", 0.5: "1/2"}.get(n, f"{n:g}")


def class_facts(name, rules):
    """How each class of the SRD casts. The tables are in the data files; these are the parts the SRD explains in sentences."""
    key = name.lower()
    ability = {"bard": "cha", "cleric": "wis", "druid": "wis", "paladin": "cha", "ranger": "wis", "sorcerer": "cha",
               "warlock": "cha", "wizard": "int"}.get(key, "")
    half = "half from level 2" if rules == "2014" else "half"
    out = {"spell_ability": ability,
           "caster": {"paladin": half, "ranger": half, "warlock": "pact"}.get(key, "full" if ability else "")}
    if rules == "2014" and key in ("cleric", "druid", "wizard", "paladin"):
        out["prepared_formula"] = "half level" if key == "paladin" else "level"
    if key == "wizard":
        out["spellbook"] = [6] + [2] * 19
    if key == "warlock":
        out["arcanum"] = {"11": 6, "13": 7, "15": 8, "17": 9}
    return out


PRIMARY = {"barbarian": [["str"]], "bard": [["cha"]], "cleric": [["wis"]], "druid": [["wis"]], "fighter": [["str", "dex"]],
           "monk": [["dex"], ["wis"]], "paladin": [["str"], ["cha"]], "ranger": [["dex"], ["wis"]], "rogue": [["dex"]],
           "sorcerer": [["cha"]], "warlock": [["cha"]], "wizard": [["int"]]}


def mark_feat_choices(features):
    """2024: these features let the player pick a feat of one kind."""
    for f in features:
        if f["name"] in ("Fighting Style", "Epic Boon"):
            f["feat_category"] = f["name"]
    return features


def spell_facts(desc):
    """What a spell's text says about its attack roll and whether it heals."""
    m = re.search(r"\b(melee|ranged) spell attack", desc, re.I)
    save = re.search(r"\b(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) saving throw", desc, re.I)
    heals = bool(re.search(r"\bregains?\b[^.]{0,60}\bhit points?\b", desc, re.I)) and not re.search(r"can't regain|cannot regain", desc, re.I)
    out = {"attack": m.group(1).lower() if m else "", "healing": heals, "saves": [save.group(1)] if save else []}
    if re.search(r"\b(?:create|conjure|raise)s? a (?:\w+ ){0,3}(?:wall|curtain)\b|\bwall (?:of [\w ]+ )?(?:springs|appears)", desc, re.I):
        return {**out, "area": {"shape": "wall"}}
    m = re.search(r"(\d+)[- ]foot(?:[- ](?:radius|high|tall|wide|long|\d+-foot-\w+|by)[-, ]*)*[- ](sphere|cone|line|cube|cylinder|emanation|square)", desc, re.I)
    if m:
        out["area"] = {"shape": m.group(2).lower(), "size": int(m.group(1))}
    return out


def feature_levels(name, features, rules):
    """Fills in Ability Score Improvements a file leaves out: the levels are the same in every copy of the SRD."""
    asi = "Ability Score Improvement"
    want = [4, 8, 12, 16] + ([19] if rules == "2014" else []) + {"Fighter": [6, 14], "Rogue": [10]}.get(name, [])
    have = {f["level"] for f in features if f["name"] == asi}
    text_ = next((f["description"] for f in features if f["name"] == asi), "")
    return sorted(features + [{"name": asi, "level": n, "description": text_} for n in want if n not in have], key=lambda f: f["level"])


def cantrip_steps(text_):
    """'2d10 at level 5, 3d10 at 11' in any wording: the numbers in brackets after each level."""
    return {m.group(1): m.group(2) for m in re.finditer(r"(\d+)(?:th|st)?(?: level)? \((\d+d\d+)\)", text_ or "")}


TIEFLING_2014 = [{"name": "Thaumaturgy", "level": 1}, {"name": "Hellish Rebuke", "level": 3, "note": "2nd-level spell, once per long rest"},
                 {"name": "Darkness", "level": 5, "note": "once per long rest"}]
