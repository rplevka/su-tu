# Brand assets

Mark for **Soutoky** (label `Soutok-Y`). Concept: a circle holding two rivers
that merge and read as the letter Y. The mark can stand in for the trailing Y
of the wordmark.

## Files

### Line mark

- `soutok-mark.svg` - vector, 512 px default, viewBox 0 0 832 832, single path,
  transparent background, fill `#34334a`
- `soutok-mark.png` - 832 x 832 PNG of the same mark on white

### Circular icon

Same geometry as `soutok-mark.svg`, cropped to a filled disc with transparent
corners. Both files share the 832 x 832 coordinate space, so a map marker anchor
maps to the disc centre at `416,416`.

- `soutok-pin.svg` - white disc, navy mark
- `soutok-pin-inverse.svg` - navy `#34334a` disc, white mark
- `png/soutok-pin-{24,48,72,96,144}.png` - raster exports of `soutok-pin.svg`
- `png/soutok-pin-inverse-{48,96}.png` - raster exports of the inverse

No stroke is simplified. The path from `soutok-mark.svg` is placed unchanged on
the disc, so the double-line Y and the inner ring stay identical at every size.

## Origin

The mark comes from draft `Y6`, a compact lockup generated with Recraft v4.1
raster. It was located in that image by pixel scan, cropped to a square with
6 percent padding, upscaled to 832 px with Lanczos, then traced to a single
filled path with potrace. Draft images were removed from the repository.
