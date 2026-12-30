# Filling the compendium

The app comes without rules data. It has converters for the System Reference Documents (SRD), the part of the D&D rules that Wizards of the Coast released under a free licence (CC BY 4.0).

## The quick way

Close the table, then double-click **`import-srd.bat`** and choose a number:

| Number | Source | Rules |
|---|---|---|
| 1 | 5e-bits, SRD 5.1 | 2014 |
| 2 | 5e-bits, SRD 5.2.1 | 2024 |
| 3 | Open5e, SRD 5.1 | 2014 |
| 4 | Open5e, SRD 5.2 | 2024 |
| 5 | A folder, ZIP or JSON file you already have | |

It takes about 10 seconds. **Choose 2 for the 2024 rules, 1 for the 2014 rules, or run it twice for both.** Each character picks which rules it follows.

The two sources hold the same document, typed out by different people. 5e-bits has fuller class tables and languages; Open5e has more rules text and lists every magic weapon and armor separately. Importing both sources of one edition merges them: entries with the same name are replaced by the newer import.

## By command

```
python sheets/import_srd.py --download 5e-bits-2024
python sheets/import_srd.py --download open5e-2014
python sheets/import_srd.py path/to/folder-or-file.zip
```

On Windows use `.venv\Scripts\python`, on macOS and Linux `.venv/bin/python`. `--format` forces one converter when a folder holds several formats. `--db` writes to another file.

## The converters

Each source and edition has its own, in `sheets/srd`:

| Converter | Reads |
|---|---|
| `fivebits_2014.py` | `src/2014/en` of [5e-bits/5e-database](https://github.com/5e-bits/5e-database) (`5e-SRD-*.json`) |
| `fivebits_2024.py` | `src/2024/en` of the same project |
| `open5e_2014.py` | `data/v2/wizards-of-the-coast/srd-2014` of [open5e/open5e-api](https://github.com/open5e/open5e-api) |
| `open5e_2024.py` | `data/v2/wizards-of-the-coast/srd-2024` of the same project |
| `oracle_json.py` | This app's own format, described below |

For a folder or ZIP, the converter is found by itself. These projects can change their files at any time. If a download stops working, get an older copy of the project from GitHub and import it as a folder.

## Importing again

- An entry keeps its number while its name and source stay the same, so characters, encounters and notes that use it keep working.
- Your own entries are never touched.
- The database as it was is kept as `reference/dnd5e.sqlite.before-import`.
- If anything goes wrong, nothing is changed.

To start over, close the table, delete `reference/dnd5e.sqlite` and import again.

## Your own entries

The DM can write entries in the app, without files: open **Compendium** and press **New**. See the [Manual](MANUAL.md#compendium).

## The app's own format

Use this for another publisher's SRD, or for many entries of your own at once. **Import only what you have the right to use.** [`example-compendium.json`](example-compendium.json) is a working sample.

```json
{
  "format": "oracle-compendium",
  "version": 1,
  "source": { "name": "My Setting", "abbr": "MYS" },
  "spells": [ { "name": "Grave Mist", "level": 2, "school": "Necromancy", "description": "…" } ],
  "monsters": [],
  "items": []
}
```

`source` names the book in the app. Every list is optional, and every entry needs only a `name`. Text may use `**bold**`, `*italic*`, `- lists`, `| tables |` and `[[spell:Fireball]]` links.

| List | Fields besides `name` and `description` |
|---|---|
| `spells` | `level` (0 is a cantrip), `school`, `casting_time`, `range`, `components`, `duration`, `concentration`, `ritual`, `higher_levels`, `classes` (list), `damage`, `damage_types` (list), `saves` (list), `attack` (`melee` or `ranged`), `healing`, `area` (`shape`, `size`), `cantrip_damage` (`{"5": "2d10"}`) |
| `monsters` | `size`, `type`, `subtype`, `alignment`, `cr`, `ac`, `hp`, `hit_dice`, `speed`, `abilities` (`{"str": 10}`), `saves`, `skills` (`{"Stealth": "+5"}`), `vulnerabilities`, `resistances`, `immunities`, `condition_immunities`, `senses`, `passive_perception`, `languages`, `gear`, `environments`, and lists of `{name, description}`: `traits`, `actions`, `bonus_actions`, `reactions`, `legendary_actions`, `mythic_actions` |
| `items` | `type` (`weapon`, `armor`, `shield`, `ring`…), `rarity`, `attunement` (true, or by whom), `value` (`15 gp`), `weight`. Weapons: `category` (`simple`, `martial`), `damage`, `versatile_damage`, `damage_type`, `range`, `properties` (list), `mastery`, `bonus`. Armor: `armor` (`light`, `medium`, `heavy`, `shield`), `ac`, `ac_bonus`, `strength`, `stealth_disadvantage` |
| `classes` | `hit_die`, `spell_ability`, `caster` (`full`, `half`, `half from level 2`, `third`, `pact`), `saves` (list), `primary`, `multiclass_proficiencies`, `cantrips`, `prepared`, `known` (20 numbers each), `table` (`[{label, values}]`), `features` (`[{name, level, description}]`) |
| `subclasses` | `class`, `short_name`, `features` |
| `species` | `size`, `speed`, `ability_bonuses` (`+2 Dex, +1 Wis`), `traits` (`[{name, description}]`), `spells` (`[{name, level}]`) |
| `backgrounds` | `skills`, `tools`, `languages`, `ability_scores`, `feat`, `feature_name`, `feature`, `equipment` |
| `feats` | `category`, `prerequisite`, `ability_choices` (list), `ability_max`, `repeatable` |
| `rules` | `category` |
| `options`, `deities`, `languages`, `hazards`, `vehicles`, `objects`, `rewards`, `facilities` | `subtitle`, `fields` (`{"Speed": "40 ft."}`) |

## Writing a converter

Copy `sheets/srd/oracle_json.py`. A converter has a `NAME`, a `find(files)` that recognises its files, and a `convert(files, folder)` that returns a dictionary in the format above. Add it to `ENGINES` in `sheets/import_srd.py`.
