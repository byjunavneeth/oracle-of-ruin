"""Turns the text of a rules entry into what the pages show.

Entries are written in a small part of Markdown: **bold**, *italic*, "- " lists, "## " headings,
"| a | b |" tables (the first row is the header) and [[spell:Fireball]] links to other entries.

  rich   that text as it is, for the compendium panel
  plain  the same without the marks, for the character sheets
"""
import re

ABILITY = {"str": "Str", "dex": "Dex", "con": "Con", "int": "Int", "wis": "Wis", "cha": "Cha"}
ABILITY_KINDS = [("trait", "Trait"), ("action", "Action"), ("bonus", "Bonus Action"), ("reaction", "Reaction"),
                 ("legendary", "Legendary Action"), ("mythic", "Mythic Action")]


def tidy(s):
    """Markdown from any source, in the form the pages understand."""
    s = str(s or "").replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " ")
    s = re.sub(r"\*\*\*(.+?)\*\*\*", r"**\1**", s)
    s = re.sub(r"(?<![\w*])__(.+?)__(?!\w)", r"**\1**", s)
    s = re.sub(r"(?<![\w_])_([^_\n]+)_(?![\w_])", r"*\1*", s)
    s = re.sub(r"!?\[([^\[\]]+)\]\((?:[^()]|\([^)]*\))*\)", r"\1", s)  # links to other sites' pages
    lines, out = s.split("\n"), []
    for i, line in enumerate(lines):
        line = line.rstrip()
        bare = line.strip()
        ruler = bool(re.fullmatch(r"\|?(\s*:?-{2,}:?\s*\|)*\s*:?-{2,}:?\s*\|?", bare)) and "|" in bare
        if ruler:
            continue
        after = lines[i + 1].strip() if i + 1 < len(lines) else ""
        in_table = bare.startswith("|") or ("|" in bare and (re.fullmatch(r"[|:\-\s]+", after or "x") is not None and "-" in after)) \
            or ("|" in bare and out and out[-1].startswith("|"))
        if in_table:
            cells = [c.strip().replace("*", "") for c in bare.strip("|").split("|")]
            if any(cells):
                out.append("| " + " | ".join(c or "–" for c in cells) + " |")
            continue
        line = re.sub(r"^(\s*)[*•+]\s+", r"- ", line)
        line = re.sub(r"^#{4,}\s*", "### ", line)
        out.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


def plain(s):
    s = re.sub(r"\[\[(?:[^\[\]|]*\|)?(?:\w+:)?([^\[\]|]+)\]\]", r"\1", str(s or ""))
    s = re.sub(r"\*\*(.+?)\*\*", r"\1", s)
    s = re.sub(r"(?<![\w*])\*(?!\s)([^*\n]+?)\*(?!\w)", r"\1", s)
    return re.sub(r"^#{1,3}\s+", "", s, flags=re.M)


def text(s, rich=False):
    return "" if s is None else str(s) if rich else plain(s)


def render(e, rich=False):
    """One piece of text, a {"name", "entries"} block, or a list of them, as text."""
    if e is None:
        return ""
    if isinstance(e, list):
        return "\n".join(x for x in (render(x, rich) for x in e) if x)
    if isinstance(e, dict):
        name, body = text(e.get("name"), rich).rstrip("."), render(e.get("entries") or [], rich)
        if not name:
            return body
        return f"**{name}.** {body}".strip() if rich else f"{name}.\n{body}".strip()
    return text(e, rich)


def description(entries, higher=None, rich=False):
    """An entry's text, then what changes at higher levels."""
    return "\n\n".join(x for x in (render(entries or [], rich), render(higher or [], rich)) if x).strip()


def _bonuses(d):
    return ", ".join(f"{ABILITY.get(k, k.title() if k.islower() else k)} {v}" for k, v in d.items())


def monster_extra_fields(j, rich=False):
    """Stat block lines the database has no column for (saves, skills, defences, senses, gear)."""
    pairs = [("Saving Throws", _bonuses(j.get("save") or {})), ("Skills", _bonuses(j.get("skill") or {}))]
    for key, label in (("vulnerable", "Vulnerabilities"), ("resist", "Resistances"), ("immune", "Immunities"),
                       ("conditionImmune", "Condition Immunities"), ("senses", "Senses"), ("gear", "Gear")):
        pairs.append((label, text(j.get(key) or "", rich)))
    return [(k, v) for k, v in pairs if v]


def monster_sections(j, rich=False):
    """[(kind, name, text)] for a monster's traits, actions and so on."""
    return [(kind, text(it.get("name") or "").rstrip("."), render(it.get("entries") or [], rich))
            for key, kind in ABILITY_KINDS for it in j.get(key) or []]
