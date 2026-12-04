# Card2Print

Makes Bambu Studio print files (.3mf) of a Pokemon card. Nothing is sent to the printer; you open the file in Bambu Studio yourself.

## Use it

1. Needs: Node.js (any recent version; nothing to install with npm), a browser (tested in Chrome), and an internet connection (card lookup, and the 3D view and file writer load from a public CDN).
2. Open a terminal in this folder and run `node serve.mjs`. Leave it running; it prints `Card2Print at http://127.0.0.1:8123/`.
3. Open http://127.0.0.1:8123/ in the browser.
4. Type a card's name (`charizard`), or its set and number (`base1 4`, `sv01 1`), press Find, and click the card you mean. Its picture appears.
5. Choose the kind, the nozzle, how many colours are loaded and which colours (click a swatch to change it), then press Build.
6. Press "Download for Bambu Studio (.3mf)". The browser saves it in its usual downloads folder, named after the card and kind (for example `charizard-base1-4-flat.3mf`). Open it in Bambu Studio, check the filaments match the AMS slots, slice and print.

If you change anything after a build (card, kind, nozzle, colours), the download button goes away until you press Build again, so the file always matches the screen. Stop the page with Ctrl+C in the terminal.

## Kinds

- Flat colour card: 63 x 88 mm, 0.8 mm thick, each part of the picture in the nearest of your filament colours, one object.
- Raised relief: one colour (filament 1); a 0.6 mm card with up to 0.6 mm raised where the picture is brighter.
- Layered 3D card: 3 pieces (background, character, frame) cut from the picture by a depth model, laid side by side; stack and glue them afterwards. The first layered build downloads the depth model (about 23 MB, from jsDelivr and Hugging Face); the browser keeps it for later builds. Without a connection at that moment the page says so; the other two kinds still work.

Print settings (export3mf.js, `CARD_SETTINGS`): layer 0.08 mm, supports off, no brim; the 0.2 mm nozzle changes nozzle and line widths. Each value's source or "GUESS" is in the comments there.

## Checks (for changes to the tool)

- The two page tests drive headless Chrome with playwright-core, which this tool does not install: set `PLAYWRIGHT_DIR` to a folder whose `node_modules` holds it, and `CHROME` if Chrome is not at `C:/Program Files/Google/Chrome/Application/chrome.exe`.
- `node test/test_cards.mjs`: the lookup against the real card service and the page (about 6 requests to it).
- `node test/test_page.mjs`: builds all three kinds, checks the downloads, then slices the flat card once with the Bambu Studio command line (needs 10 GB free memory; files go to `test/out/`).
- `node test/test_flat.mjs`, `test_relief.mjs`, `test_layered.mjs`, `test_depth.mjs`: the print parts on their own.
- Card pictures are not kept in git. The real-card tests read `test/fixtures/card.png`, `card.rgba` (the same picture as raw RGBA bytes) and `card.json` (`{"width":600,"height":825}`); put a card picture there yourself (`test_flat` skips its real-card part without them). `test_layered` also reads `test/route/layers_3.png`, which `test_depth` writes, so run `test_depth` first on a fresh copy.
