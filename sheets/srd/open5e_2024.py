"""Open5e, SRD 5.2 (2024 rules): data/v2/wizards-of-the-coast/srd-2024/*.json
https://github.com/open5e/open5e-api
"""
from . import open5e_common as common

NAME = "Open5e, SRD 5.2 (2024 rules)"
RULES = "2024"
DOWNLOAD = common.download("srd-2024")


class Converter2024(common.Converter):
    rules = RULES


def find(files):
    return common.find(files, "srd-2024")


def convert(files, folder):
    return Converter2024(files, folder).convert()
