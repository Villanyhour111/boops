# Rendering the site's bots

The bots on the site are the app's own. `capture.mjs` runs the app's fur renderer
(`packages/shared/src/furRenderer.ts`) with a recorder in place of WebGL, and Blender path-traces
the meshes, strands and poses it would have drawn. Change a bot in the app and it changes here too.

`cast.json` holds each bot's look, in the app's `FurLook` format. `dye` is optional: it nudges a
coat whose hue drifts once light bounces around inside the fur.

You need Blender 5.3 or later (`brew install --cask blender`), ffmpeg and the repo's Node install.
Everything lands in `render/out`, which is ignored. Set `BOOPS_RENDER_OUT` to put it elsewhere.

```sh
cd apps/marketing/render
blender -b --factory-startup -P lineup.py -- --who jarvis
blender -b --factory-startup -P scenes.py -- --scene film-jarvis
node encode.mjs lineup jarvis
node encode.mjs films jarvis
```

- Scenes: `film-<bot>`, `story-wide`, `story-tall`, `night-wide`, `night-tall`.
- Encoders: `lineup`, `films`, `story`, `night`, `share`. The last one photographs `share.html`
  with Chrome, so run it after `lineup`.
- Finished frames are skipped, so an interrupted run picks up where it stopped. Delete frames to
  render them again.
- `--percent 35 --samples 12 --frames 0,40,95` gives a preview in about a minute.
- The full set takes several hours on an M1 Max.

`encode.mjs lineup` also rewrites `src/scripts/boxes.json`, which tells the page where each bot's
eyes sit.
