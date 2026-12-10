# Brand assets

Logo for **Soutoky**. A circular badge: two rivers enter the disc, meet, and
leave as one. Flat geometric shapes, no gradients, drawn in the spirit of the
the reference app mark.

## Files

- `soutok-logo.svg` - primary, 512 px default, viewBox 0 0 1024 1024,
  transparent outside the circle
- `soutok-logo-bright.svg` - lighter palette variant
- `soutok-logo-1024.png` - raster of the primary
- `png/soutok-logo-{24,48,96,192,512}.png` - size exports of the primary

## Palette

| element | primary | bright variant |
|---|---|---|
| disc field | `#bfe3f2` | `#dff2fa` |
| water | `#0b3352` | `#14608f` |
| highlight | `#ffffff` | `#ffffff` |

The disc fills the viewBox, so a map marker anchor is the centre, `50% 50%`.
Clip the circle yourself if a smaller badge is needed.

## Origin

Chosen from a Recraft v4.1 raster draft (`h3`). The draft was split into flat
colour masks, each traced to a single filled path with potrace, then recomposed
on a circle with a new palette. No generator was used for the final SVG.
