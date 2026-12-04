# Card2Print

Open https://slappysilver.github.io/card2print/ in a browser.
Type a Pokemon card's name; the page finds it through a public card service and turns it into a 3D-print file (.3mf) for a Bambu printer.
Nothing to install: you download the file and open it in Bambu Studio.

## Use it

1. Type a card's name (`charizard`), or its set and number (`base1 4`, `sv01 1`), press Find, and click the card you mean. Its picture appears.
2. Choose the kind and the nozzle. For a flat card choose Auto (the tool picks the colours the card needs) or a number of colours from 1 to 12; for the other kinds pick the filament colours (click a swatch).
3. Press Build. A flat card then shows one colour swatch per colour it chose: click a swatch to put in the colour of the spool you really have (the shapes stay as they are). Then press "Download for Bambu Studio (.3mf)". The file is named after the card and kind (for example `charizard-base1-4-flat.3mf`).
4. Open it in Bambu Studio and pick your printer before slicing; check the filaments match your AMS slots.

If you change anything after a build, the download button goes away until you press Build again, so the file always matches the screen.

## The three kinds

- Flat colour card: 63 x 88 mm, one object, the picture split into flat colours that the tool picks (Auto, or the number you choose). Parts too thin to print as a colour of their own are merged into their neighbour, so a fixed number is only met when the card has that many colours big enough to print; if not, the page says how many it could give. It is 0.8 mm thick for up to 4 colours, 1.04 mm for 5 to 8 and 1.28 mm for 9 to 12.
- Raised relief: one colour (filament 1); a 0.6 mm card with up to 0.6 mm raised where the picture is brighter (brighter parts rise, darker parts stay low).
- Layered 3D card: 3 pieces (background, character, frame) cut from the picture by a depth model, laid side by side; stack and glue them afterwards.

The first layered build downloads the depth model: about 23 MB, the code library from jsDelivr and the model files from Hugging Face. Your browser keeps them for later builds. Without a connection at that moment the page says so; the other two kinds still work.

Print settings (`CARD_SETTINGS` in export3mf.js): layer 0.08 mm, supports off, no brim; the 0.2 mm nozzle changes nozzle and line widths. The comments there say where each value comes from.

## Cards with more than four colours

A flat card can use more colours than the printer has slots (the colour count goes up to 12). The file then holds one filament per colour. The first four print as usual; where the next set of colours starts the printer pulls the filament back, stops by itself and waits. You swap the spools in the four slots as the page's instructions say, then press resume and it carries on. Up to 4 colours need no stop.

This has not yet been proven on a real printer. The slicer accepts the file and shows the stop in the right place, but watch the first print and be ready to swap.

## What it does not do

- It sends nothing to a printer. You open the file in Bambu Studio yourself.
- It stores no card pictures. The picture is fetched from the card service (TCGdex) into your browser for the build and is not saved by this tool.

## For people working on the code

Run it on your own PC: install Node.js (any recent version; no npm install needed), open a terminal in this folder, run `node serve.mjs`, and open http://127.0.0.1:8123/. Stop it with Ctrl+C.

Build and check the site folder the way GitHub does: `node scripts/build_site.mjs` (writes `_site/`; Node 24 recommended). It copies the files the page loads, stamps them with the commit, runs `test_flat`, `test_relief`, `test_layered`, `test_swapplan` and `test/test_site.mjs`, and needs playwright-core and Chrome for the last one: on a PC set `PLAYWRIGHT_DIR` in the shell to a folder whose `node_modules` holds playwright-core (and `CHROME` if Chrome is not at the default path); elsewhere run `npm ci` first. It needs no card pictures, slicer or internet card service, and says `NOT RUN` for what it cannot check.

Tests:

- Run from a fresh copy with only Node: the synthetic parts of `node test/test_flat.mjs` and `node test/test_relief.mjs`. Their real-card parts need the picture files below; without them `test_relief` prints a `NOT RUN` line and its last line says how many parts were not run.
- Need the real-card picture files, which are kept out of git: `test_flat` (real-card part), `test_relief`, `test_layered`, `test_depth`. Put a card picture at `test/fixtures/card.png`, the same picture as raw RGBA bytes at `test/fixtures/card.rgba`, and `test/fixtures/card.json` containing `{"width":600,"height":825}`. `test_depth` prints `NOT RUN` and stops without `card.png`. `test_layered` also reads `test/route/layers_3.png`, which `test_depth` writes, so run `test_depth` first.
- Need a browser library: `test_cards`, `test_page` and `test_depth` drive headless Chrome with playwright-core, which `npm ci` installs (or use `PLAYWRIGHT_DIR`). Set `PLAYWRIGHT_DIR` to a folder whose `node_modules` holds playwright-core, and `CHROME` if Chrome is not at `C:/Program Files/Google/Chrome/Application/chrome.exe` (`test_depth` always uses that path). `test_cards` makes about 6 requests to the card service.
- Need the Bambu Studio slicer: `test_page` builds all three kinds, checks the downloads, then slices the flat card once with the Bambu Studio command line (`C:/Program Files/Bambu Studio/bambu-studio.exe`; needs 10 GB free memory; files go to `test/out/`).

## Licence

The code is under the MIT licence (see LICENSE). The licence covers the code only, never card pictures or names: Pokemon and its card art belong to their owners. This is an unofficial fan-made tool.
