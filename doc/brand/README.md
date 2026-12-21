# zudo-image-tweaker docs brand

The mark is two interlocking square frames with a filled circle at the
center. The product name is `zudo-image-tweaker`, always lowercase.

This identity belongs to the official docs site (`doc/`) only.

## Files

| File | Contents |
| --- | --- |
| `source/social-card.svg` | Approved 04-tone-sliders 1200×630 path-only OGP source |
| `source/render-social-card.cjs` | Rasterizes the SVG to `public/img/social-card.png` |
| `public/img/social-card.png` | 1200×630 opaque OGP PNG (`og:image`, `twitter:image`) |
| `public/favicon.svg` | `#111111`, or `#ffffff` under `prefers-color-scheme: dark` |
| `public/favicon.ico` | Black mark on white backing, frames 16/32/48 |
| `public/favicon-16x16.png`, `public/favicon-32x32.png` | Black mark on white backing, exact sizes |

The SVG favicon uses `#111111` on light backgrounds. The white backing
belongs to the raster favicons only.

## Social card

[`source/social-card.svg`](source/social-card.svg) owns the approved
04-tone-sliders composition. It contains editable vector paths, including
the centered lowercase wordmark and the white mark. It is self-contained
and renders without fonts or external assets.

The background is charcoal `#191b1d`. Decorative tone-slider ornaments
flank the mark. Both the SVG source and the committed PNG are the approved
artwork.

## Regenerating

Normal docs builds use the committed files and need none of these tools.

### Social-card PNG

From the repository root, install the optional rendering tools into a
temporary directory:

```sh
zit_social_tools="$(mktemp -d)"
npm install --prefix "$zit_social_tools" --no-save --package-lock=false \
  @resvg/resvg-js@2.6.2 sharp@0.35.6
NODE_PATH="$zit_social_tools/node_modules" node doc/brand/source/render-social-card.cjs
```

The renderer reads the SVG, rasterizes it at 3600 px wide with resvg, then
uses sharp to remove the alpha channel, resize to 1200 px wide and encode
the opaque PNG at compression level 9. Rendering writes only
`doc/public/img/social-card.png`.
