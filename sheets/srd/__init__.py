"""Rules data: the converters for the freely licensed SRDs, and the store that puts entries in the database.

  common.py         helpers the converters share
  fivebits_*.py     the 5e-bits "5e-database" files (SRD 5.1 and SRD 5.2.1)
  open5e_*.py       the Open5e files (SRD 5.1 and SRD 5.2.1)
  oracle_json.py    this app's own file format, for anything else (see docs/SRD-IMPORT.md)
  store.py          writes entries into reference/dnd5e.sqlite

Every converter turns its files into the same "pack" (docs/SRD-IMPORT.md describes it), so each one can
be read, fixed or replaced without touching the others.
"""
