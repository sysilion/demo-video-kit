# Onboarding site

The site at https://sysilion.github.io/demo-video-kit/ (VitePress, in Korean and English).

```sh
cd site
npm install
npm run gen       # reference/cli.md from `dvk --help` (needs `npm install` in the repo root)
npm run dev       # http://localhost:5173/demo-video-kit/
npm run build     # .vitepress/dist
```

`.github/workflows/pages.yml` builds and deploys it on every push to `main` that touches `site/`, `bin/` or `src/`.

## Media

Every video on the site is rendered by dvk from the storyboards in `media-src/`:

```sh
node site/scripts/render-media.mjs                 # the hero (ko, en) and all 11 style clips
node site/scripts/render-media.mjs hero            # only the hero
node site/scripts/render-media.mjs promo keynote   # only some styles
```

- `media-src/intro.yaml`: the 30-second intro on the home page (`dev-explainer-kr`).
- `media-src/gallery.yaml`: built once per style; the first 8 seconds become the gallery loop.

The script writes `public/media/`: 720p H.264 and VP9 with a poster for the hero, 640px-wide muted loops for the styles.
