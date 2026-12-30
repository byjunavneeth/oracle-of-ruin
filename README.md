<p align="center"><img src="docs/images/banner.png" alt="Oracle of Ruin, a virtual tabletop you run yourself" width="100%"></p>

<p align="center">
  <a href="#setup"><img src="docs/icons/door2.svg" width="18" alt=""> Set it up</a> &nbsp;&nbsp;
  <a href="#join"><img src="docs/icons/party.svg" width="18" alt=""> How players join</a> &nbsp;&nbsp;
  <a href="#features"><img src="docs/icons/d20.svg" width="18" alt=""> Features</a> &nbsp;&nbsp;
  <a href="#manual"><img src="docs/icons/tome.svg" width="18" alt=""> Manual</a> &nbsp;&nbsp;
  <a href="#help"><img src="docs/icons/info.svg" width="18" alt=""> Help</a> &nbsp;&nbsp;
  <a href="#credits"><img src="docs/icons/quill.svg" width="18" alt=""> Credits</a>
</p>

# Oracle of Ruin

**A virtual tabletop for playing Dungeons & Dragons online with friends.** The Dungeon Master runs it on their own computer. Everyone else opens a link in a browser, on a computer or a phone. Players install nothing, and nobody makes an account.

It was built from scratch around one idea: only what a game needs, on a clean screen, with as little set-up as possible. You get dice, character sheets, a battle map, rules look-up and notes. There is no shop, no subscription and no advertising.

![A battle on the map: a fireball bursts in the nave of a ruined abbey, with the initiative order on the right](docs/images/battle.png)

> [!IMPORTANT]
> **Talk to each other in another app. Discord is a good choice.** Oracle of Ruin has text chat but no voice or video, on purpose: free apps already do that well. Join a Discord voice channel (or Zoom, Google Meet, or a phone call), and keep the table open in your browser. See [Playing with Discord](#discord).

<a id="setup"></a>
## <img src="docs/icons/door2.svg" width="26" alt=""> Set it up

Only the Dungeon Master does this, once. It takes about 15 minutes on Windows. No coding is needed. For a Mac or Linux, see [below](#mac).

### Step 1. Download Oracle of Ruin

<a href="../../releases/latest/download/Oracle-of-Ruin.zip"><img src="docs/images/button-app.png" alt="Download Oracle of Ruin (ZIP)" height="48"></a>

Right-click the ZIP file, choose **Extract All**, and put the folder somewhere you will find it, such as `Documents`. Do not run it from inside the ZIP. Every version, with what changed in it, is on the [Releases page](../../releases).

### Step 2. Node.js and Python

The table needs these two free programs. **The next steps look for them and offer to install them**, so you can go straight on. Press **Y** when they ask. If Windows asks for permission, allow it.

To install them yourself instead:

| Program | Where | While installing |
|---|---|---|
| **Node.js** 22.13 or later | [nodejs.org](https://nodejs.org/en/download) | Press *Next* until it is done |
| **Python** 3.10 or later | [python.org](https://www.python.org/downloads/) | Tick **Add python.exe to PATH** on the first screen |

### Step 3. Add the rules

Open the folder and double-click **`import-srd.bat`**. Type **2** for the 2024 rules or **1** for the 2014 rules, and press Enter. After about 10 seconds it says *Done*.

![The import window with a list of five choices](docs/images/rules.png)

This fills the compendium with spells, monsters, items and classes from the free rules that Wizards of the Coast publishes, the *System Reference Document* (SRD). To have both editions, run it twice.

> [!NOTE]
> **"Windows protected your PC"?** Windows shows this for files from the internet that few people have downloaded. Press **More info**, then **Run anyway**. The `.bat` files are plain text, so you can read them first.

### Step 4. Start the table

Double-click **`start.bat`**. The first time takes a few minutes, because it fetches the parts it needs. After that it takes seconds. The table opens in your browser, and this window stays open:

![The start window. Near the bottom it says "Share this link with your group", with a link that ends in trycloudflare.com](docs/images/link.png)

**The line under "Share this link with your group" is your table's address.** It ends in `trycloudflare.com`. Select it with the mouse, press Ctrl+C to copy it, and send it to your players.

- You use the table that opened in your own browser. You do not need the link.
- **The link is new every time you start.** Send the new one before each session.
- **Keep the window open while you play.** Closing it ends the session for everyone.
- If everything freezes, someone clicked inside the window, which pauses it. Press Esc.
- If Windows asks about the firewall, allow *Private networks*.

### Step 5. Set your DM password

Next to `start.bat`, make a text file called **`DMPASSWORD.txt`**. Write a password on the first line and save. It works at once. **Until you do this, anyone with the link can sign in as the Dungeon Master.**

### Step 6. Make your campaign

In the browser, press **New Player** and type your name, then **New Campaign**, then choose **The Dungeon Master** and press **Enter**. You are at the table.

**Next time, only step 4 is left**: double-click `start.bat` and send the new link.

<a id="join"></a>
## <img src="docs/icons/party.svg" width="26" alt=""> How players join

Players open the link and make three choices. On the first visit they press **New Player**, and **New** to make a character.

| 1. Your name | 2. The campaign | 3. Your character |
|---|---|---|
| ![Choosing a player](docs/images/join-1.png) | ![Choosing a campaign](docs/images/join-2.png) | ![Choosing a character](docs/images/join-3.png) |

After **Enter**, this is the table. The Dungeon Master has a few more buttons than the players.

![The table with numbers on its parts](docs/images/table.png)

| | |
|---|---|
| **1** | Chat, and the history of rolls beside it |
| **2** | The table. Dice land here, and battles open here |
| **3** | The dice bar. Type `1d20+5` and press **Roll** |
| **4** | The tabs: character sheet, compendium, notes, handouts and more |
| **5** | **Combat** opens the battle map (DM) |

<a id="discord"></a>
## <img src="docs/icons/speech.svg" width="26" alt=""> Playing with Discord

1. Everyone joins a **voice channel** in your Discord server. Discord is free.
2. The DM posts the table's link in a text channel. Pin it, and replace it each session.
3. Keep Discord running in the background and the table in front. On a phone, join the voice channel first, then open the link in the browser.

Nobody needs to share a screen. Everyone sees the same map and dice in their own browser. Music and sound effects also play in each browser, so the DM does not stream them, and everyone can set their own volume. Headphones stop others from hearing them twice.

<a id="features"></a>
## <img src="docs/icons/d20.svg" width="26" alt=""> Features

### <img src="docs/icons/d6.svg" width="20" alt=""> Dice

- 3D dice with real physics. Everyone sees the same dice land the same way
- d4 to d20 and d100, mixed rolls, modifiers, advantage, disadvantage and keep-highest
- Hidden rolls that only you and the DM see
- Saved rolls for each character, and a history of every roll
- Any number on a sheet, in a rule, in a note or in the chat can be clicked to roll
- Your own dice: 10 finishes, 12 patterns or your own picture, colours, number fonts, and the way they fade away

### <img src="docs/icons/shield.svg" width="20" alt=""> Character sheets

- 2014 or 2024 rules, chosen for each character
- A step-by-step maker with search for spells and equipment
- Level Up that shows every change before saving, and multiclassing
- Automatic Armor Class, spell slots, spell counts, save DC and proficiencies. Any number can be typed over
- Spell cards with rolls for attack, damage and healing
- Short and long rests, death saves, exhaustion, coins, inventory and attunement
- Homebrew classes, subclasses, species and backgrounds
- Changes save by themselves, and hit points stay the same on the sheet and the map

![A wizard's spell page beside the table](docs/images/sheet.png)

### <img src="docs/icons/map.svg" width="20" alt=""> Battle map

- Your own maps as pictures or looping videos, an empty grid, or a whiteboard
- Finds a map's printed grid and lines up with it
- Tokens with pictures, hit points, 15 conditions, size, facing and colour
- Walls and doors with line of sight: players see only what their token sees, and cannot walk through walls
- Explored places can stay visible, dimmed. Areas can be hidden or shown by hand
- 3D-looking spell and attack effects that stop at walls and spill through doors
- Initiative order with rounds, filled by everyone's rolls
- Drawing, shapes, pictures, a ruler that counts feet, and undo
- Notes on the map that only the DM sees
- Saved battles

| What the DM sees | What a player sees |
|---|---|
| ![The whole map with walls and hidden monsters](docs/images/sight-dm.png) | ![Only the lit room; the rest is black](docs/images/sight-player.png) |

### <img src="docs/icons/compendium.svg" width="20" alt=""> Compendium

- Spells, monsters, items, feats, rules, species, backgrounds and more, with search
- Four converters for the free rules, for 2014 and 2024
- The DM can write new entries, copy and change existing ones, and hide them from players
- A simple file format for adding many entries at once

### <img src="docs/icons/quill.svg" width="20" alt=""> Notes and story

- Session log, lore, NPCs and private notes, with `[[links]]` between them and to the rules
- Handouts: pictures, PDF, Word and text, shown to everyone with one button
- Encounters with an XP budget, and DM prep that players never see
- Text chat with clickable dice
- A name maker for people, creatures, taverns, towns, ships, items and more

| Encounters | Lore | Names |
|---|---|---|
| ![An encounter with its XP budget](docs/images/encounter.png) | ![A lore page with links](docs/images/lore.png) | ![Ten names](docs/images/names.png) |

### <img src="docs/icons/mixer.svg" width="20" alt=""> Sound and look

- Ambience and a soundboard with your own files, heard by everyone
- Dice and spell sounds, made for this app
- Your own picture or video behind the table, and pictures laid on it
- 8 ready-made colour themes, colours taken from your picture, or your own
- Fonts for titles, headings and text, or your own font file

| Writing an entry | Colours and fonts |
|---|---|
| ![The form for a new spell](docs/images/entry.png) | ![Colour themes and font choices](docs/images/look.png) |

### <img src="docs/icons/user.svg" width="20" alt=""> For everyone

- Works on phones and tablets, with nothing to install
- Several campaigns and any number of characters
- Reconnects by itself, keeps unsaved text, and combines two people's edits
- Automatic backups with one-click restore

| Dice | Battle | Sheet |
|---|---|---|
| ![Dice on a phone](docs/images/phone-dice.png) | ![A battle on a phone](docs/images/phone-map.png) | ![A sheet on a phone](docs/images/phone-sheet.png) |

**What it does not do:** voice or video, ready-made adventures or maps, and automatic feat or condition effects. It is made for one group at a time, not as a public service.

<a id="manual"></a>
## <img src="docs/icons/tome.svg" width="26" alt=""> Manual

<a href="../../raw/main/docs/Oracle-of-Ruin-Manual.pdf"><img src="docs/images/button-manual.png" alt="Download the manual (PDF)" height="48"></a>

The manual explains every part, for the DM and for players. Send the PDF to your players, or [read it here](docs/MANUAL.md).

| Other guides | |
|---|---|
| [Backups](docs/BACKUPS.md) | How they work, a second place, and putting one back |
| [Filling the compendium](docs/SRD-IMPORT.md) | The four converters and the file format |
| [Legal and privacy](LEGAL.md) | Data, licences and what you may share |
| [Changes](CHANGELOG.md) | What is new in each version |

<a id="reach"></a>
## <img src="docs/icons/eye.svg" width="26" alt=""> Who can reach your table

| | How to start | Who can open it |
|---|---|---|
| **Online** | `start.bat` | Anyone who has the link |
| **Local only** | After the first `start.bat`: open a terminal in the folder and type `npm start` | You at `http://localhost:3000`, and devices on your own network at `http://<your computer's address>:3000` |

`start.bat` uses a free **Cloudflare quick tunnel**: a path from a web address to your computer. It needs no account, no payment and no changes to your router.

- **Players have no passwords.** Anyone who has the link can open the table and pick any player. Send it only to your group, and do not post it in public.
- The link stops working when you close the window.
- Traffic passes through Cloudflare, and [its terms](https://www.cloudflare.com/website-terms/) apply. Cloudflare offers quick tunnels for testing, with no promise that they are always up.
- For an address that never changes, you need your own domain and a named Cloudflare tunnel.

<a id="backups"></a>
## <img src="docs/icons/save.svg" width="26" alt=""> Backups and updates

**Backups are automatic.** Everything your group makes is in the `data` folder. It is copied at every start and every hour to a folder next to the app, called `<app folder> backups`. To go back to an earlier day, double-click `restore-backup.bat`.

**Set up a second place**, in case the drive fails. Make a text file called `BACKUPFOLDER.txt` next to `start.bat`, with a folder's path on the first line, for example `E:\Oracle backups` or a Google Drive folder. [More about backups](docs/BACKUPS.md).

**To update**, download the newest version from the [Releases page](../../releases/latest), unpack it, and copy `data`, `reference`, `DMPASSWORD.txt` and `BACKUPFOLDER.txt` from the old folder into the new one.

<a id="help"></a>
## <img src="docs/icons/info.svg" width="26" alt=""> Help

| What you see | What to do |
|---|---|
| *Node.js* or *Python is still missing* | Install it by hand from step 2, then double-click the file again |
| *A part could not be fetched* | Check the internet connection, then double-click `start.bat` again |
| *The rest of Oracle of Ruin is not next to this file* | Right-click the ZIP and choose **Extract All** first |
| No link appears | Wait a minute; it tries again by itself. If it gives up, close the window and start again later |
| A player's link does not open | It may be last session's link. Copy the one in the window now |
| The compendium is empty | Run `import-srd.bat`, then close and start the table again |
| No dice, or a blank table | That browser needs an internet connection and 3D graphics. Try an up-to-date Chrome, Edge or Firefox |
| No sound | Click the page once, then check the speaker button at the top and the phone's silent switch |
| *Port 3000 is already in use* | The table is already running in another window |

More answers are in the [manual](docs/MANUAL.md#problems).

<a id="mac"></a>
<details>
<summary><b>Mac and Linux</b></summary>

Install Node.js and Python, open a terminal in the folder, and run:

```
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm install
.venv/bin/python sheets/import_srd.py
npm start
```

Then open `http://localhost:3000`. For a link to share, install [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) and start with `ORACLE_TUNNEL=1 npm start`. This has been tested on Windows only.

</details>

<details>
<summary><b>Settings</b></summary>

Environment variables, set before starting. None is needed for normal use.

| Name | What it does |
|---|---|
| `PORT` | The table's port (3000) |
| `ORACLE_SHEETS_PORT` | The character sheets' internal port (5057) |
| `ORACLE_TUNNEL=1` | Open a Cloudflare quick tunnel |
| `ORACLE_CLOUDFLARED` | The path of `cloudflared`, if it is not found |
| `ORACLE_OPEN=1` | Open the browser at start |
| `ORACLE_DATA_DIR`, `ORACLE_BACKUP_DIR` | Where data and backups are kept |
| `ORACLE_DND_DB` | The rules database (`reference/dnd5e.sqlite`) |
| `ORACLE_PYTHON` | The Python to use |

</details>

<details>
<summary><b>For developers</b></summary>

```
browser ──► Node server (port 3000)              server/server.js
              ├─ /            the table           public/      (plain JavaScript, no build step)
              ├─ /api/*       players, campaigns, lore, notes, battles
              ├─ /ws          live dice, battle map, chat
              └─ /cs/*  ──►  character sheets and compendium (Flask, only on this computer)   sheets/
```

The rules converters are in `sheets/srd`, one file for each source and edition. `tools` holds the scripts that make the PDF manual and the icons in these pages.

</details>

<a id="legal"></a>
## <img src="docs/icons/scroll.svg" width="26" alt=""> Privacy and legal

- **The makers of this software collect nothing.** No tracking, no accounts, no advertising. Your data stays on the computer that runs the table.
- The person who runs the table can read everything on it, including private notes and hidden rolls.
- Browsers fetch the 3D and PDF libraries from jsDelivr, and the tunnel uses Cloudflare. Both see IP addresses, like any website.
- The download contains no rulebooks, adventures, maps or music. Add only what you have the right to use.
- It comes with no warranty. Keep backups.

The full text is in [LEGAL.md](LEGAL.md).

Oracle of Ruin is an unofficial fan project. It is not affiliated with, endorsed, sponsored or approved by Wizards of the Coast LLC. Dungeons & Dragons and D&D are trademarks of Wizards of the Coast LLC.

<a id="credits"></a>
## <img src="docs/icons/quill.svg" width="26" alt=""> Credits

**Rules.** This work includes material from the System Reference Document 5.1 and the System Reference Document 5.2.1 by Wizards of the Coast LLC, available at [dndbeyond.com/srd](https://www.dndbeyond.com/srd). Both are licensed under the [Creative Commons Attribution 4.0 International License](https://creativecommons.org/licenses/by/4.0/legalcode). The converters rearrange the text and correct a few typing slips.

| What | Who | Licence |
|---|---|---|
| Rules files the importer can download | [5e-bits](https://github.com/5e-bits/5e-database) and [Open5e](https://github.com/open5e/open5e-api) | 5e-bits: MIT. Rules text: CC BY 4.0 |
| Cinzel and Cinzel Decorative (fonts) | Natanael Gama, The Cinzel Project Authors | [SIL Open Font License 1.1](public/assets/fonts/OFL-Cinzel.txt) |
| EB Garamond (font) | Georg Duffner, Octavio Pardo, The EB Garamond Project Authors | [SIL Open Font License 1.1](public/assets/fonts/OFL-EBGaramond.txt) |
| First names and surnames | [Popular Names by Country](https://github.com/sigpwned/popular-names-by-country-dataset) | CC0, public domain |
| 3D graphics | [three.js](https://threejs.org) | MIT |
| Dice physics | [Rapier](https://rapier.rs) by Dimforge | Apache 2.0 |
| PDF reader | [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla | Apache 2.0 |
| Server parts | [ws](https://github.com/websockets/ws), [Flask](https://flask.palletsprojects.com) | MIT, BSD 3-Clause |
| Tunnel | [cloudflared](https://github.com/cloudflare/cloudflared) by Cloudflare | Apache 2.0 |

All three fonts may be used freely, also commercially.

Everything else was made for this project: the code, icons, dice models, dice and spell sounds, cloud picture, fantasy names, and the map and characters in the screenshots. Much of it was written with the help of Claude, an AI assistant by Anthropic.

## Licence

The code is under the [MIT licence](LICENSE): use it, change it and share it, and keep the licence text with it.
