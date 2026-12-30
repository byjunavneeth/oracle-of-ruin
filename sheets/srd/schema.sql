-- The rules database: empty until an SRD is imported or the DM adds entries.

CREATE TABLE IF NOT EXISTS armor (
    item_id INTEGER PRIMARY KEY REFERENCES items(id),
    armor_class TEXT,
    bonus_ac TEXT,
    strength_required TEXT,
    stealth_disadvantage INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS backgrounds (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    source_id INTEGER REFERENCES sources(id),
    skills TEXT,
    tools TEXT,
    languages TEXT,
    ability_desc TEXT,
    feat TEXT,
    feature_name TEXT,
    equipment TEXT,
    description TEXT
, raw_json TEXT);

CREATE TABLE IF NOT EXISTS bestiary (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    size TEXT,
    type TEXT,
    subtype TEXT,
    alignment TEXT,
    challenge_rating TEXT,
    armor_class TEXT,
    hit_points TEXT,
    hit_dice TEXT,
    speed_text TEXT,
    str INTEGER, dex INTEGER, con INTEGER,
    inte INTEGER, wis INTEGER, cha INTEGER,
    passive_perception TEXT,
    languages TEXT,
    environments TEXT,
    source_id INTEGER REFERENCES sources(id),
    raw_json TEXT
);

CREATE TABLE IF NOT EXISTS bestiary_abilities (
    id INTEGER PRIMARY KEY,
    monster_id INTEGER NOT NULL REFERENCES bestiary(id),
    kind TEXT NOT NULL,
    name TEXT,
    description TEXT
);

CREATE TABLE IF NOT EXISTS bestiary_lore (
            monster_id INTEGER PRIMARY KEY REFERENCES bestiary(id), description TEXT, raw_json TEXT);

CREATE TABLE IF NOT EXISTS class_features (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    subclass_id INTEGER REFERENCES subclasses(id),
    name TEXT NOT NULL,
    level INTEGER NOT NULL,
    description TEXT NOT NULL,
    source_id INTEGER REFERENCES sources(id)
);

CREATE TABLE IF NOT EXISTS classes (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    source_id INTEGER REFERENCES sources(id),
    hit_die TEXT,
    spellcasting_ability TEXT,
    caster_progression TEXT
, saves TEXT, primary_ability TEXT, mc_profs TEXT, reskin_of TEXT, raw_json TEXT);

CREATE TABLE IF NOT EXISTS compendium_extra (
            id INTEGER PRIMARY KEY, cat TEXT NOT NULL, name TEXT NOT NULL, source_id INTEGER REFERENCES sources(id),
            subtitle TEXT, fields TEXT, description TEXT, raw_json TEXT);

-- Each entry as it was imported or typed in, so the DM can copy and edit it.
CREATE TABLE IF NOT EXISTS pack_entries (
    kind TEXT NOT NULL,
    entry_id INTEGER NOT NULL,
    entry TEXT NOT NULL,
    PRIMARY KEY (kind, entry_id)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS feats (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    source_id INTEGER,
    source_abbr TEXT DEFAULT '',
    category TEXT DEFAULT '',
    prerequisite TEXT DEFAULT '',
    ability TEXT DEFAULT '',
    repeatable INTEGER DEFAULT 0,
    description TEXT DEFAULT '',
    raw_json TEXT
);

CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    source_id INTEGER REFERENCES sources(id),
    kind TEXT NOT NULL,
    item_type TEXT,
    category TEXT,
    rarity TEXT,
    attunement TEXT,
    requires_attunement INTEGER NOT NULL DEFAULT 0,
    value INTEGER,
    weight REAL,
    description TEXT,
    raw_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rules_glossary (
    id INTEGER PRIMARY KEY,
    term TEXT NOT NULL,
    category TEXT NOT NULL,
    description TEXT,
    source_id INTEGER REFERENCES sources(id)
, raw_json TEXT);

CREATE TABLE IF NOT EXISTS sources (
    id INTEGER PRIMARY KEY,
    abbr TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS species (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES species(id),
    size TEXT,
    speed_text TEXT,
    ability_bonuses TEXT,
    source_id INTEGER REFERENCES sources(id),
    raw_json TEXT
);

CREATE TABLE IF NOT EXISTS species_spells (
    id INTEGER PRIMARY KEY,
    species_id INTEGER NOT NULL REFERENCES species(id),
    spell_name TEXT NOT NULL,
    gain_level INTEGER,
    note TEXT
);

CREATE TABLE IF NOT EXISTS species_traits (
    id INTEGER PRIMARY KEY,
    species_id INTEGER NOT NULL REFERENCES species(id),
    name TEXT,
    description TEXT
);

CREATE TABLE IF NOT EXISTS spell_classes (
    spell_id INTEGER NOT NULL REFERENCES spells(id),
    class_id INTEGER NOT NULL REFERENCES classes(id),
    PRIMARY KEY (spell_id, class_id)
);

CREATE TABLE IF NOT EXISTS spell_damage (
    id INTEGER PRIMARY KEY,
    spell_id INTEGER NOT NULL REFERENCES spells(id),
    base_damage TEXT NOT NULL,
    damage_types TEXT,
    level_increases TEXT,
    description TEXT
);

CREATE TABLE IF NOT EXISTS spells (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    level INTEGER NOT NULL,
    school TEXT,
    casting_time TEXT,
    range TEXT,
    components TEXT,
    duration TEXT,
    concentration INTEGER NOT NULL DEFAULT 0,
    ritual INTEGER NOT NULL DEFAULT 0,
    description TEXT,
    source_id INTEGER REFERENCES sources(id),
    raw_json TEXT
);

CREATE TABLE IF NOT EXISTS subclasses (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id),
    name TEXT NOT NULL,
    short_name TEXT,
    description TEXT,
    source_id INTEGER REFERENCES sources(id)
);

CREATE TABLE IF NOT EXISTS weapons (
    item_id INTEGER PRIMARY KEY REFERENCES items(id),
    weapon_category TEXT,
    damage TEXT,
    damage_two_handed TEXT,
    damage_type TEXT,
    range TEXT,
    properties TEXT,
    bonus TEXT
);

CREATE TABLE IF NOT EXISTS wondrous_items (
    item_id INTEGER PRIMARY KEY REFERENCES items(id),
    tier TEXT,
    bonus_ac TEXT,
    bonus_weapon TEXT,
    bonus_spell_attack TEXT,
    bonus_spell_save_dc TEXT
);

CREATE INDEX IF NOT EXISTS feats_name ON feats(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_backgrounds_name ON backgrounds(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_bestiary_abilities_monster ON bestiary_abilities(monster_id);

CREATE INDEX IF NOT EXISTS idx_bestiary_cr ON bestiary(challenge_rating);

CREATE INDEX IF NOT EXISTS idx_bestiary_name ON bestiary(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_bestiary_source ON bestiary(source_id);

CREATE INDEX IF NOT EXISTS idx_bestiary_type ON bestiary(type);

CREATE INDEX IF NOT EXISTS idx_classes_name ON classes(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_extra_cat_name ON compendium_extra(cat, name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_features_class ON class_features(class_id);

CREATE INDEX IF NOT EXISTS idx_features_subclass ON class_features(subclass_id);

CREATE INDEX IF NOT EXISTS idx_items_name ON items(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_items_source ON items(source_id);

CREATE INDEX IF NOT EXISTS idx_items_type ON items(item_type);

CREATE INDEX IF NOT EXISTS idx_rules_category ON rules_glossary(category);

CREATE INDEX IF NOT EXISTS idx_rules_term ON rules_glossary(term COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_species_name ON species(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_species_spells_species ON species_spells(species_id);

CREATE INDEX IF NOT EXISTS idx_species_traits_species ON species_traits(species_id);

CREATE INDEX IF NOT EXISTS idx_spell_classes_class ON spell_classes(class_id);

CREATE INDEX IF NOT EXISTS idx_spell_damage_spell ON spell_damage(spell_id);

CREATE INDEX IF NOT EXISTS idx_spells_level ON spells(level);

CREATE INDEX IF NOT EXISTS idx_spells_name ON spells(name COLLATE NOCASE);

CREATE INDEX IF NOT EXISTS idx_spells_school ON spells(school);

CREATE INDEX IF NOT EXISTS idx_spells_source ON spells(source_id);

CREATE INDEX IF NOT EXISTS idx_subclasses_class ON subclasses(class_id);
