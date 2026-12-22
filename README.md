# Bin Studio for FRC 2064

Open [Bin Studio](https://bins.2064.team) in a modern browser. The single file contains the model engine, fonts, icons and interface. It works offline and can be copied to a shop computer.

## Make a bin

1. Set width and depth in 42 mm cells and overall height in millimeters. Press Enter to apply typed values. The starting model matches the team's 2 × 1 scoop bin at 83.5 × 41.5 × 42 mm.
2. Choose columns, rows or a grid. The counts refer to compartments. Two columns create one integral wall. For two compartments, adjust the split from the left or front. Larger counts divide the space evenly. The scoop and label shelf can each be switched off.
3. Drag to rotate or use the view selector. Scroll or pinch to zoom. With the preview focused, use arrows, +, − and Home. Colors only affect the preview.
4. Download the current STL or choose 3MF from the arrow beside it. To share one Bambu Studio / OrcaSlicer print profile across every bin, open **Print settings** and upload any `.3mf` project saved from Bambu Studio (`File → Save Project As`). Once saved, **Download 3MF** and the **3MF pack** embed those printer, filament, process, and object settings into every generated bin, with STL still available from the arrow menu. Check bed margins and drawer clearance. Custom sizes can exceed the printer bed or drawer height.

## Decide quantities as you go

Open **Print list** to download the starter models and count sheet.

The 65 base bins and 19 extras come from [the simple bin count sheet](test/fixtures/simple-bin-counts.csv), combined by design. The eight suggested trials add four 2 × 1 bins with two columns, two 2 × 2 bins with four compartments and two 3 × 2 bins with three columns. Print one of each divider type before committing to the rest. No drawer assignments are required.

Open **Print list** to change a target or enter good copies under **Made**. Each row opens its design in the editor. **Add to target** increases the planned quantity or adds a custom model. The quick picks always show the original suggestions. The print list saves locally in the current browser when permitted. Export the CSV to share counts or keep a copy before moving the page. **STL pack** generates one model per unfinished design plus a CSV. Use **Left** for the slicer's copy count.

All 15 starter designs sliced without warnings in OrcaSlicer using the [reference settings](test/fixtures/check-settings.json). Both the original and generated undivided 2 × 1 sliced to 210 layers and 29.74 g. Material estimates depend on settings. For custom sizes the editor approximates filament use from the walls, features and base. Test fit with actual hardware before running batches.

## Maintenance

Use Node.js 24+ and npm from this directory.

```sh
npm ci
npm run build
npx playwright install chromium
npm test
```

The build writes the standalone `bin-studio.html` to the project root. The tests compare the 12 open bins against [volumes measured from the original Packout STLs](test/fixtures/cad-volumes-mm3.json) in cubic millimeters, check watertight meshes and verify the exports. The offline browser test skips when Chromium is unavailable. Set `CHROMIUM_PATH` for a locally installed executable. Run `BIN_PACK_OUT=. npm test` with Chromium available to refresh the starter CSV and ZIP from a clean browser session.

The model generator lives in [model.js](src/model.js), the estimates in [stock.js](src/stock.js) and the offline bundler in [build.mjs](build.mjs). The page uses the standalone M3 Expressive UI components.

## Hosting on Vercel

[Production fallback](https://bins2064team.vercel.app) · [Vercel project](https://vercel.com/levifitzpatrick1s-projects/bins.2064.team)

The custom domain belongs to the separate `bins.2064.team` Vercel project. Its Cloudflare record in the `2064.team` zone is a DNS-only CNAME named `bins` pointing to `736ae6e10979102e.vercel-dns-017.com` with automatic TTL. If the Vercel project moves, check the recommended target in the new project's domain settings.

The deployment directory is `dist` and `/api/profile` stores the team's shared Bambu print profile in a private Vercel Blob store (`BLOB_READ_WRITE_TOKEN`). The build copies the standalone editor to `dist/index.html`. The [Vercel configuration](vercel.json) asks search engines to skip indexing it. Anyone with the address can use it. The editor keeps print-list quantities on that browser and origin, while uploaded Bambu print settings sync across everyone on the website (and fall back to local browser storage when opened as an offline file).

For a new checkout, sign in to Vercel and link the repository root to the team's existing Bin Studio project. From the repository root, run

```sh
npx --yes vercel@59.26.0 login
npx --yes vercel@59.26.0 link --project bins.2064.team --team levifitzpatrick1s-projects
```

The local link goes in the ignored `.vercel` directory. After linking, publish an update and verify the hosted editor with

```sh
npm test
npm run deploy
BIN_STUDIO_URL=https://bins.2064.team npm test
```

The hosted test uses a clean browser, compares the response to the local build, and exercises the same print list and downloads as the offline test. Set the URL to the current production deployment if DNS is still pending.
