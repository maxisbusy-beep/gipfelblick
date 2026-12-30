# Gipfelblick

Point your phone at the mountains and see their names. Covers the Alps, Bavaria and nearby hills.

It is a plain web page: no build step. GitHub Pages serves these files as they are.

- `app.js`: camera, zoom, compass and labels
- `worker.js`: downloads terrain and works out which peaks are in view
- `peaks.json`: about 29,000 peaks with height, country and range
- `sw.js`: keeps the app and terrain on the phone for offline use

Peaks: Wikidata (CC0). Terrain: Mapzen Terrain Tiles on AWS (see https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Font: Overpass (SIL OFL 1.1).
