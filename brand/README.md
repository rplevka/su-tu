# Brand assets

Mark for **Soutoky** (label `Soutok-Y`). Concept: a circle holding two rivers
that merge and read as the letter Y. The mark can stand in for the trailing Y
of the wordmark.

## Files

### Line mark

- `soutok-mark.svg` - vector, 512 px default, viewBox 0 0 832 832, single path,
  transparent background, fill `#34334a`
- `soutok-mark.png` - 832 x 832 PNG of the same mark on white

### Map pin

Solid circular badge, transparent outside the circle, for markers in the web
and mobile map.

- `soutok-pin.svg` - navy `#34334a` disc, white Y, 512 px default
- `soutok-pin-gradient.svg` - same shape, disc gradient `#34334a` to `#21a3d6`
- `png/soutok-pin-{24,48,72,96,144}.png` - raster exports of `soutok-pin.svg`

The pin keeps only the circle and a simplified Y. The Y uses three round-capped
strokes instead of the double-line outline of the line mark, because the outline
collapses below roughly 64 px. Both files share the same 832 x 832 coordinate
space, so a marker anchor maps to the circle centre at `416,416`.

## Origin

The line mark comes from draft `Y6`, a compact lockup generated with Recraft
v4.1 raster. The mark was located in that image by pixel scan, cropped to a
square with 6 percent padding, upscaled to 832 px with Lanczos, then traced to a
single filled path with potrace. The pin was redrawn from that geometry.
Draft images were removed from the repository.
