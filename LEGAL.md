# Legal and privacy

This page describes how the software works and which licences apply. It is not legal advice.

## Privacy

**The people who make this software collect nothing.** There is no telemetry, analytics, advertising, account or update check, and no server run by the project. The code sends nothing about you, your group or your games to its authors.

**Where your data is.** Everything is stored on the computer that runs the table, in its `data` folder, and in the backup folders you choose. That includes player names, characters, notes, chat, rolls and uploaded files. The person who runs the table can read all of it, including private notes and hidden rolls.

**In each player's browser.** One cookie keeps you signed in for up to 60 days. The browser's own storage keeps settings and unsaved text. Neither is used for tracking.

**Other companies that are contacted**, because the parts they provide are needed:

| Who | When | What for |
|---|---|---|
| jsDelivr (`cdn.jsdelivr.net`) | Each browser that opens the table | The 3D library, the dice physics and the PDF reader |
| Cloudflare | Only when the tunnel is on | Carries the traffic between players and your computer |
| GitHub | The first `start.bat`, and when you import an SRD by download | The tunnel program and the SRD files |
| npm and PyPI | The first start | The packages the app needs |

Like any website, they see the IP address that asks, and their own privacy terms apply. Run without the tunnel if you do not want traffic to pass through Cloudflare.

**If you run a table, you are responsible for your players' data.** Tell them what is stored, and delete it when they ask: *Remove Player* and *Delete campaign* do that in the app. Backups keep older copies until they are replaced or you delete them. Privacy law, such as the GDPR, may apply to you if you run a table for more than your own circle, and extra care is needed with children.

## Security

- Players have no passwords. Anyone who can open the page can pick any player.
- The DM password is optional, and is kept as plain text in `DMPASSWORD.txt`. Do not use a password you use elsewhere.
- On a home network the page is not encrypted. Through the tunnel it is (`https`).
- Do not keep anything secret or sensitive in the app.

## No warranty

The software is provided "as is", without warranty of any kind, under the [MIT licence](LICENSE). The authors are not liable for lost data, downtime or anything else that comes from using it. Keep [backups](docs/BACKUPS.md).

## What you add is yours to answer for

The app lets you import rules and upload maps, pictures, music, fonts and documents, and shows them to everyone at your table. Use only what you have the right to use. Buying a book, a map or a song usually does not give you the right to share copies. Do not publish your `data` or `reference` folder; `.gitignore` keeps both out of Git.

## Dungeons & Dragons

Oracle of Ruin is unofficial. It is not affiliated with, endorsed, sponsored or approved by Wizards of the Coast LLC. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC, used here only to say what the software is for.

This download holds no Wizards of the Coast pictures, books, settings or characters. Its calculations follow the rules in the System Reference Documents, and its converters produce material from them. Both documents are licensed under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/legalcode):

> This work includes material from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

> This work includes material from the System Reference Document 5.2.1 ("SRD 5.2.1") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.

The converters change the material: they rearrange it, turn it into tables and links, and correct a few typing slips. If you pass on a database made with them, keep these notices. The app shows a short credit under each SRD entry.

The SRD files themselves are downloaded from two independent projects, which are not part of this one:

- [5e-bits/5e-database](https://github.com/5e-bits/5e-database), MIT licence
- [open5e/open5e-api](https://github.com/open5e/open5e-api). Only its Wizards of the Coast SRD data is read, not its pictures or other publishers' books

## Included in this download

| What | From | Licence |
|---|---|---|
| Cinzel | The Cinzel Project Authors | [SIL OFL 1.1](public/assets/fonts/OFL-Cinzel.txt) |
| Cinzel Decorative | Natanael Gama | [SIL OFL 1.1](public/assets/fonts/OFL-CinzelDecorative.txt) |
| EB Garamond | The EB Garamond Project Authors | [SIL OFL 1.1](public/assets/fonts/OFL-EBGaramond.txt) |
| First names and surnames (`public/js/names-people.js`) | [Popular Names by Country](https://github.com/sigpwned/popular-names-by-country-dataset) | CC0, public domain |
| Cloud picture, dice, icons, dice and effect sounds | Made for this project with its own code | MIT |

The SIL Open Font License allows personal and commercial use. The fonts may be passed on with the app, together with their licence texts, but not sold on their own.

The screenshots in `docs/images` show a made-up campaign and a map drawn for this project. Rules text in them comes from the SRD 5.2.1, credited above. Screenshots of the start window show a link that no longer works.

## Loaded or installed when you run it

| What | Licence |
|---|---|
| [three.js](https://threejs.org) | MIT |
| [Rapier](https://rapier.rs) | Apache 2.0 |
| [PDF.js](https://mozilla.github.io/pdf.js/) | Apache 2.0 |
| [ws](https://github.com/websockets/ws) | MIT |
| [Flask](https://flask.palletsprojects.com) and its packages | BSD 3-Clause, MIT |
| [cloudflared](https://github.com/cloudflare/cloudflared) | Apache 2.0 |

`public/sounds/recorded/CREDITS.txt` names the makers of recorded sounds the app can play. Those recordings are not in this download.

Much of the code was written with the help of an AI assistant (Claude, by Anthropic).
