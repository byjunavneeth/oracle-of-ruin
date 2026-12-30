"""Sorts spells, weapons and monster attacks into battle-map effects: a shape plus a look.

Pure functions, no database. Each effect is a dict:
  name, shape (one of SHAPES), look (one of LOOKS), looks (choices when there are several),
  school (colour of a "magic" look), size and width in feet, range in feet (0: no limit known),
  lasting (stays on the map), self (played on the caster, nothing to aim).
The drawing is in public/js/effects.js; the server checks the same names in server/combat.js.
"""
import re

SHAPES = ("cone", "line", "burst", "square", "aura", "wall", "bolt", "melee", "target")
DAMAGE = ("acid", "bludgeoning", "cold", "fire", "force", "lightning", "necrotic", "piercing",
          "poison", "psychic", "radiant", "slashing", "thunder")
LOOKS = DAMAGE + ("healing", "magic")
PHYSICAL = ("bludgeoning", "piercing", "slashing")

# Where the rules below would guess wrong: damage that is a side effect, darkness and mist, a storm's strikes.
FIXES = {
    "web": {"look": "magic"}, "teleport": {"look": "magic"}, "teleportation circle": {"look": "magic"},
    "darkness": {"look": "necrotic"}, "hunger of hadar": {"look": "necrotic"}, "fog cloud": {"look": "cold"},
    "stinking cloud": {"look": "poison"}, "sleet storm": {"look": "cold"},
    "call lightning": {"size": 5, "lasting": False},
}

DAMAGE_RE = re.compile(r"\b(" + "|".join(DAMAGE) + r")\b(?=[^.]{0,40}\bdamage)", re.I)
LASTING_RE = re.compile(
    r"for the duration|until the spell ends|ends? (?:its|their) turn|starts? (?:its|their) turn|difficult terrain"
    r"|(?:heavily|lightly) obscured|lasts for", re.I)


def _feet(pattern, text):
    m = re.search(pattern, text, re.I)
    return int(m.group(1)) if m else 0


def damage_looks(text):
    """Damage types named in a text, in order."""
    return list(dict.fromkeys(x.lower() for x in DAMAGE_RE.findall(text or "")))


def area(text):
    """(shape, size, width) of the area a text describes, or None."""
    t = re.sub(r"[‐-―]", "-", text or "")
    n = _feet(r"(\d+)[- ](?:foot|feet|ft\.?)[- ]cone", t)
    if n:
        return "cone", n, 0
    n = _feet(r"(\d+)[- ](?:foot|feet|ft\.?)(?:[- ]long)?(?:,? (?:\d+)[- ](?:foot|feet)[- ]wide)?[- ]line\b", t) \
        or _feet(r"\bline (?:that is |that's |of [a-z ]{1,30})?(\d+) (?:feet|ft\.?) long", t) \
        or _feet(r"\bline\b[^.]{0,60}?(\d+) (?:feet|ft\.?) long", t)
    if n:
        return "line", n, _feet(r"(\d+)[- ](?:feet|foot|ft\.?)[- ]wide", t) or 5
    n = _feet(r"(\d+)[- ](?:foot|feet|ft\.?)[- ]emanation", t) \
        or _feet(r"(?:each|every|any|all) (?:other )?(?:[a-z'-]+ ){0,6}?(?:creatures?|targets?|enem(?:y|ies))[^.]{0,50}? within (\d+) (?:feet|ft\.?) of (?:you|it|him|her|them|the (?!point|target|creature))", t)
    if n:
        return "aura", n, 0
    n = _feet(r"(\d+)[- ](?:foot|feet|ft\.?)[- ]radius", t) or _feet(r"radius of (\d+) feet", t)
    if n:
        return "burst", n, 0
    n = _feet(r"(\d+)[- ](?:foot|feet|ft\.?)[- ](?:cube|square)", t) or _feet(r"cube (?:up to )?(\d+) feet", t)
    if n:
        return "square", n, 0
    return None


def _effect(name, shape, look, size=0, width=0, rng=0, lasting=False, on_self=False, looks=None, school=""):
    looks = [x for x in (looks or []) if x in LOOKS]
    return {"name": name, "shape": shape, "look": look, "looks": looks if len(looks) > 1 else [],
            "school": school or "", "size": int(size or 0), "width": int(width or 0),
            "range": int(rng or 0), "lasting": bool(lasting), "self": bool(on_self)}


def spell_effect(name, school, description, raw):
    """The effect of a spell. raw: the spell's reference data, for its area, range and damage tags."""
    raw = raw or {}
    text = description or ""
    tags, areas, attack = (set(raw.get(k) or []) for k in ("miscTags", "areaTags", "spellAttack"))
    rng = raw.get("range") or {}
    dist = rng.get("distance") or {}
    kind, unit, amount = rng.get("type"), dist.get("type"), dist.get("amount") or 0
    reach = amount if unit == "feet" and kind == "point" else 5 if unit == "touch" else 0
    if unit == "miles":
        reach = 0
    on_self = unit == "self"

    looks = [x for x in raw.get("damageInflict") or [] if x in DAMAGE]
    in_text = damage_looks(text)
    looks.sort(key=lambda x: (x in PHYSICAL, in_text.index(x) if x in in_text else 99))
    look = FIXES.get(name.lower(), {}).get("look") or (looks[0] if looks else "healing" if "HL" in tags else "magic")
    if look not in looks:
        looks = []

    found = area(text)
    size = found[1] if found else 0
    width = 0
    if "W" in areas:
        shape = "wall"
        size = _feet(r"(\d+) (?:feet|ft\.?) long", text) or _feet(r"(\d+)[- ]foot[- ]long", text) or 60
        width = _feet(r"(\d+) (?:feet|foot) thick", text) or 5
    elif kind == "cone" or "N" in areas:
        shape, size = "cone", amount if kind == "cone" else size or 30
    elif kind == "line" or "L" in areas:
        shape, size = "line", amount if kind == "line" else size or 60
        width = _feet(r"(\d+)[- ](?:feet|foot)[- ]wide", text) or 5
    elif kind in ("emanation", "radius", "sphere", "hemisphere") and unit == "feet":
        shape, size = "aura", amount
    elif found and found[0] == "aura" and on_self:
        shape = "aura"
    elif areas & {"S", "Y", "R", "H"}:
        shape = "aura" if on_self and size else "burst"
        size = size or 20
    elif kind == "cube" or areas & {"C", "Q"}:
        shape, size = "square", amount if kind == "cube" else size or 15
    elif found and found[0] in ("cone", "line", "burst", "square") and not areas:
        shape, size, width = found
    elif "M" in attack or (unit == "touch" and looks):
        shape = "melee"
    elif "R" in attack or (
            looks and reach > 5 and (not raw.get("savingThrow") or re.search(r"\b(?:ray|beam|bolt|hurl)\b", text, re.I))):
        shape = "bolt"
    else:
        shape = "target"
    if shape in ("bolt", "melee", "target"):
        size = 0
    instant = all(d.get("type") == "instant" for d in raw.get("duration") or [{"type": "instant"}])
    lasting = shape == "wall" or (not instant and shape not in ("bolt", "melee", "target")
                                  and (shape == "aura" or bool(LASTING_RE.search(text))))
    out = _effect(name, shape, look, size, width, reach, lasting, on_self and shape in ("target", "aura"), looks, school)
    return {**out, **FIXES.get(name.lower(), {})}


def weapon_effects(name, damage_type, rng, properties):
    """A weapon's attacks: its strike, its shot, or both for a thrown weapon."""
    look = (damage_type or "").lower()
    look = look if look in DAMAGE else "slashing"
    props = {str(p).split("|")[0] for p in properties or []}
    far = _feet(r"(\d+)", str(rng or ""))
    if far and "T" not in props:
        return [_effect(name, "bolt", look, rng=far)]
    out = [_effect(name, "melee", look, rng=10 if "R" in props else 5)]
    if far:
        out.append(_effect(f"{name} (thrown)", "bolt", look, rng=far))
    return out


def attack_effects(name, text):
    """What a monster's action shows on the map, worked out from its text; [] for actions with nothing to show."""
    text = text or ""
    name = re.sub(r"\s*\((?:Recharge|Costs|\d+/Day|\d+/Turn|Recharges)[^)]*\)", "", name or "", flags=re.I).strip()
    looks = damage_looks(text)
    look = looks[0] if looks else "healing" if re.search(r"regains? [^.]*hit points", text, re.I) else "magic"
    roll = re.search(r"\b(melee|ranged)( or ranged)?\b[^.:]{0,30}attack", text, re.I)
    if roll and not re.match(r"\s*multiattack", name, re.I) and re.search(r"to hit|attack roll|hit:", text, re.I):
        reach = _feet(r"reach (\d+)", text) or 5
        far = _feet(r"range (\d+)", text)
        out = []
        if roll.group(1).lower() == "melee":
            out.append(_effect(name, "melee", look, rng=reach, looks=looks))
        if roll.group(1).lower() == "ranged" or roll.group(2):
            out.append(_effect(f"{name} (ranged)" if out else name, "bolt", look, rng=far, looks=looks))
        return out
    found = area(text)
    if found and (looks or re.search(r"saving throw", text, re.I)):
        shape, size, width = found
        rng = _feet(r"within (\d+) (?:feet|ft\.?) of (?:it|the)", text) if shape in ("burst", "square") else 0
        return [_effect(name, shape, look, size, width, rng if rng > size else 0,
                        bool(re.search(r"(?:starts?|ends?) its turn in|lasts for|remains", text, re.I)),
                        shape == "aura", looks)]
    if re.search(r"saving throw", text, re.I) and (looks or re.search(r"\btarget", text, re.I)):
        return [_effect(name, "target", look, rng=_feet(r"within (\d+) (?:feet|ft\.?)", text), looks=looks)]
    if re.search(r"\d+d\d+", text) and look != "magic":
        around = _feet(r"each [^.]{0,40}within (\d+) feet of [A-Z]", text)
        if around:
            return [_effect(name, "aura", look, around, on_self=True, looks=looks)]
        return [_effect(name, "target", look, rng=_feet(r"within (\d+) (?:feet|ft\.?)", text), looks=looks,
                        on_self=bool(re.search(r"^(?:the|it)?[^.]{0,40} regains? [^.]*hit points", text, re.I)))]
    return []


def spells_named(raw):
    """Names of the spells in a monster's spellcasting data."""
    names = []
    for kind in ("trait", "action", "bonus", "reaction", "legendary"):
        for block in (raw or {}).get(kind) or []:
            names += re.findall(r"\[\[spell:([^\]|]+)", str(block))
    return list(dict.fromkeys(n.strip().lower() for n in names))
