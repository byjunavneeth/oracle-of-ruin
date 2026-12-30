"""This app's own file format (docs/SRD-IMPORT.md): for a third-party SRD, or rules you wrote yourself.

One JSON file, or a folder or ZIP of them, each starting with {"format": "oracle-compendium", "version": 1, ...}.
"""
from .store import KINDS

NAME = "Oracle compendium file"
RULES = None
DOWNLOAD = None
FORMAT = "oracle-compendium"


def find(files):
    """The first compendium file, or None. Its name, not a folder: every such file is a pack of its own."""
    return next(iter(all_packs(files)), None)


def all_packs(files):
    out = []
    for name in files.names[:2000]:
        try:
            data = files.json(name)
        except (ValueError, OSError):
            continue
        if isinstance(data, dict) and data.get("format") == FORMAT:
            out.append(name)
    return out


def convert(files, name):
    data = files.json(name)
    if data.get("version") != 1:
        raise ValueError(f"{name}: this app reads version 1 of the format, not {data.get('version')}")
    source = data.get("source")
    if not isinstance(source, dict) or not str(source.get("name") or "").strip():
        raise ValueError(f'{name}: "source" needs a "name", such as {{"name": "My setting", "abbr": "MINE"}}')
    unknown = [k for k in data if k not in (*KINDS, "format", "version", "source", "licence", "license", "notes", "hidden")]
    if unknown:
        raise ValueError(f"{name}: unknown sections: {', '.join(unknown)}. The known ones are {', '.join(KINDS)}")
    for kind in KINDS:
        rows = data.get(kind, [])
        if not isinstance(rows, list) or any(not isinstance(e, dict) for e in rows):
            raise ValueError(f'{name}: "{kind}" must be a list of entries')
        for n, e in enumerate(rows, 1):
            if not str(e.get("name") or "").strip():
                raise ValueError(f'{name}: entry {n} of "{kind}" has no "name"')
    return {**{k: data[k] for k in KINDS if k in data}, "source": source}
