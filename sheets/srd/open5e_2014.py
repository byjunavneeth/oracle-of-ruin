"""Open5e, SRD 5.1 (2014 rules): data/v2/wizards-of-the-coast/srd-2014/*.json
https://github.com/open5e/open5e-api
"""
from . import open5e_common as common

NAME = "Open5e, SRD 5.1 (2014 rules)"
RULES = "2014"
DOWNLOAD = common.download("srd-2014")
# The rest of the app calls it what the SRD's own text calls it.
SUBCLASS = {"Fiend": "The Fiend"}


class Converter2014(common.Converter):
    rules = RULES

    def subclasses(self):
        return [{**s, "name": SUBCLASS.get(s["name"], s["name"])} for s in super().subclasses()]


def find(files):
    return common.find(files, "srd-2014")


def convert(files, folder):
    return Converter2014(files, folder).convert()
