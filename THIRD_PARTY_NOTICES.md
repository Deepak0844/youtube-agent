# Third-party notices

What third-party material the video kit, the app and the render image ship. Read from files in the repo and from the installed `node_modules` on 2026-11-03 (no installs, no network). Anything not proven by a file is marked `UNKNOWN: needs owner check`. This is a fact sheet, not legal advice. Extends `remotion/kit/LICENSES.md`.

"Attribution" means a visible credit or a notice that must travel with the files.

| Item | Used for | Licence | Source | Attribution | Open question |
|---|---|---|---|---|---|
| `@imgly/background-removal-node` 1.4.5 | Background removal for cut-outs (Collage, stickers), run in a separate process by the worker; its model files ship inside the package | AGPL-3.0 (see its LICENSE.md) | https://github.com/imgly/background-removal-js | The AGPL is satisfied for personal use: running the unmodified program, and not conveying copies, carries no conditions (section 2). If this app is ever shared, offered over a network to other people, or the package is modified, the source obligations apply: replace the package or get its commercial licence first. | `npm audit` shows one high advisory for the zod 3.25.76 it needs (memory use on oversized validated lists); it only validates the small options object we pass, inside the isolated process. Lodash and sharp are overridden to fixed versions. |
| Remotion (`remotion`, `@remotion/player` 4.0.542 in package.json; cli, bundler, renderer 4.0.542 in render image) | Kit scenes, in-app preview player, server-side renders | Remotion License (package.json says `SEE LICENSE IN LICENSE.md`). Free for individuals, for-profit orgs up to 3 employees, non-profits, evaluators. Others need a Company License. Header notes the terms change in Remotion 5.0. | https://github.com/remotion-dev/remotion/blob/main/LICENSE.md, https://www.remotion.pro/license | None named in LICENSE.md | OWNER TO CONFIRM: does the Free License cover a self-run automated render pipeline (LICENSE.md text does not mention automated or server-side rendering)? Is the owner an "individual" for this project (ADR 0002 records yes, 2026-10-24)? Re-check before any upgrade to 5.x or if a company starts using it. |
| `@remotion/shapes`, `@remotion/paths` 4.0.542 | Render image (imported by model-written TSX scenes, ADR 0009) and app dependencies (their typings, for the TSX type-check); the scene kit does not import them | Remotion License (same as above). Note: their npm metadata, and so `package-lock.json`, says "MIT"; we treat them as Remotion License, like the rest of the Remotion monorepo | https://github.com/remotion-dev/remotion | None | Keep: allowed imports of the TSX path (`src/server/core/tsx-check.ts`). |
| claude-faceless-shorts-creator (the `yt-kit` drawing library, `remotion/kit/tsxlib`) | Code scenes: vetted components (backdrop, title, kicker, captions, progress bar, tech props, electricity props) that model-written TSX imports as `yt-kit` | MIT, Copyright (c) 2026 Hasan Aboul Hasan (read from that repo's LICENSE). Full text under "MIT notice" below. | the owner's earlier repo: `lib/shorts.tsx`, `lib/techprops.tsx`, `lib/electric.tsx` | The copyright and permission notice must stay with copies: each ported file carries it in its header comment, and the text is below. | None. Restyled and adapted; the notice stays. |
| ffmpeg / ffprobe (host) | Sound mix, QA scan, 16:9 / 1:1 re-frame, probe (`src/server/render/*`, `src/server/core/reframe.ts`) | Depends on the build installed on the host. UNKNOWN: needs owner check (README only says "ffmpeg and ffprobe on PATH"). Re-frame uses libx264, which makes a build GPL. | https://ffmpeg.org/legal.html | None for use. Only matters if the binary is redistributed. | The repo does not ship or redistribute a host ffmpeg. Owner check: which build is installed, and that it is never baked into an image or shared. |
| ffmpeg inside the render image | Not installed by `infra/Dockerfile.render` (no apt ffmpeg). Remotion's own compositor may carry its own build. | UNKNOWN: needs owner check (the compositor package is not in `node_modules` here; not read) | https://www.remotion.dev/docs/miscellaneous/ffmpeg-licensing (not fetched) | UNKNOWN | After `npm ci` in the image, read the licence files of the `@remotion/compositor-*` package and confirm the ffmpeg build is LGPL/GPL and what that asks if the image is ever shared. |
| Chrome Headless Shell | Page renderer in the render image (`npx remotion browser ensure`) | Chromium: BSD-3-Clause plus bundled third-party licences. UNKNOWN: not verified from a file in the repo. | https://www.chromium.org/chromium-os/licensing/ | Only if the image is redistributed | UNKNOWN: needs owner check, image is not redistributed today. |
| lucide-react ^1.61.0 (app), 1.23.0 (render image) | App UI icons | ISC (read from `node_modules/lucide-react/package.json` and LICENSE: "Copyright (c) 2026 Lucide Icons and Contributors") | https://github.com/lucide-icons/lucide | Licence notice must stay with copies; npm keeps it. No visible credit. | The image copy 1.23.0 was not read; new kit does not import it. |
| chroma-js 3.2.0 | Render image only (installed from the old kit); not imported anywhere in `src`, `remotion`, `scripts` (grep) | UNKNOWN: needs owner check (not in `node_modules` here; not read) | https://github.com/gka/chroma.js | UNKNOWN | Candidate to drop from `infra/Dockerfile.render`; then the question goes away. |
| react / react-dom 19.3.0 | App and kit | MIT (react read from node_modules) | https://github.com/facebook/react | Notice stays with copies | None. |
| cartoon-shorts (`remotion/kit/toon/upstream`, `engine-kit/cartoon-shorts`) | Cartoon styles: puppets, set pieces and the five looks, drawn by `yt-toon/*` components; style guides for the engine | MIT, Copyright (c) 2026 Matteoikarieth96 (read from the upstream LICENSE) | https://github.com/Matteoikarieth96/cartoon-shorts | The copyright and permission notice must stay with copies: `engine-kit/cartoon-shorts/LICENSE`; `MANIFEST.json` lists every copied file and local patch | None. |
| next 16.4.3, zod 4.6.7, sonner 2.0.8 | App | MIT (read from node_modules) | npm | Notice stays with copies | None. |
| sharp ^0.35.5 (+ `@img/sharp-libvips-*`) | Image handling | sharp: Apache-2.0 (read). libvips binaries (`@img/sharp-libvips-*`): UNKNOWN: needs owner check (LGPL expected, not read) | https://github.com/lovell/sharp | Apache notices stay with copies | Read the libvips licence file if the app is ever distributed as a package. |
| Other npm packages (radix-ui, ai SDK, bullmq, ioredis, pg, undici, ipaddr.js, clsx, tailwind-merge, tailwindcss, and so on) | App and worker | UNKNOWN: needs owner check (not individually read) | npm | Notice stays with copies | Run a licence report (for example `npx license-checker`) once; this pass did not install anything. |
| Inter (variable ttf) | Kit UI font (`remotion/kit/theme.ts`), render image | SIL OFL 1.1 (`infra/render/fonts/OFL-Inter.txt`) | https://github.com/google/fonts/tree/main/ofl/inter | OFL text must travel with the font; no visible credit. Done in `Dockerfile.render`. | None. |
| JetBrains Mono | Kit mono font | SIL OFL 1.1 (`OFL-JetBrainsMono.txt`) | https://github.com/google/fonts/tree/main/ofl/jetbrainsmono | Same as Inter | None. |
| Space Grotesk, Spectral (Medium, SemiBold), Source Serif 4 | Old-kit brand fonts, in render image | SIL OFL 1.1 (`OFL-SpaceGrotesk.txt`, `OFL-Spectral.txt`, `OFL-SourceSerif4.txt`) | https://github.com/google/fonts (see `infra/render/fonts/README.md` for each file URL) | Same as Inter | None. |
| Archivo Black, Fraunces, IBM Plex Sans, IBM Plex Mono (Regular, Medium), Noto Serif, Poppins (SemiBold, ExtraBold) | Video style fonts (`remotion/kit/presets.ts`), in render image | SIL OFL 1.1 (`OFL-ArchivoBlack.txt`, `OFL-Fraunces.txt`, `OFL-IBMPlexSans.txt`, `OFL-IBMPlexMono.txt`, `OFL-NotoSerif.txt`, `OFL-Poppins.txt`) | https://github.com/google/fonts (see `infra/render/fonts/README.md` for each file URL) | Same as Inter | None. |
| Noto Sans Devanagari, Tamil, Telugu, Kannada, Malayalam | Indic caption fallback (`remotion/kit/fonts`, `infra/render/fonts`) | SIL OFL 1.1 (OFL-*.txt beside each file) | https://github.com/google/fonts (see `remotion/kit/fonts/FONTS.md`) | Same as Inter | None. |
| Instrument Sans (latin woff2) and Noto Sans (latin plus Indic woff2) | App UI fonts (`src/ui/fonts.ts`, `public/fonts`) | SIL OFL 1.1 (`public/fonts/licences/*.OFL.txt`; checksums in `public/fonts/SHA256SUMS.txt`) | https://github.com/Instrument/instrument-sans, https://github.com/notofonts | Licence text kept in `public/fonts/licences` | None. |
| Natural Earth 110m country outlines | Map scene (`remotion/kit/world.ts`, rounded to 0.5 degree) | Public domain (per `remotion/kit/LICENSES.md`; carried over from the old kit header) | https://www.naturalearthdata.com/about/terms-of-use/ | None | Terms page not re-fetched this pass. |
| Chess piece art | Chess scene (`remotion/kit/Chess.tsx`) | Original flat glyphs drawn for this project (code comment). The old kit's cburnett set was deliberately not copied. | none (own work) | None | Owner to confirm the glyphs were drawn fresh and not traced from another set. The comment is the only evidence. |
| SFX library, 4 clips (`assets-builtin/audio/sfx`): piano-c-maj, piano-g-maj, piano-a-min, piano-f-maj | Post-mix sound effects | Own work: catalog `source` = gen_chords.py deterministic additive synth. (The generator script is not in the repo; the catalog entry is the evidence.) | none (own work) | None | The 29 ElevenLabs-generated SFX clips were REMOVED on 2026-11-03 because their licence was not guaranteed (no plan name or date). |
| Music library, 0 clips (`assets-builtin/audio/music`) | Background beds | All 6 ElevenLabs-generated beds were REMOVED on 2026-11-03 because their licence was not guaranteed. Nothing ships; a video with no bed is voice only. | n/a | None | None. |
| `@xterm/xterm` 6.0.0, `@xterm/addon-fit` 0.11.0 | The terminal on a lemo film's Session tab | MIT (read from node_modules) | https://github.com/xtermjs/xterm.js | Notice stays with copies; npm keeps it | None. |
| `node-pty` 1.1.0 | The Mac helper only (`helper/`): the pseudo-terminal Claude Code runs in | MIT (read from helper/node_modules) | https://github.com/microsoft/node-pty | Notice stays with copies | Not shipped in any image. |
| lemo-opuscar (pinned commit 439b98af, not in this repo) | The Lemo tab's films; downloaded to `~/ytstudio-films` by `helper/mac/setup.sh` | Code MIT; guides CC BY-NC 4.0 with a permission for people working on their own film; samples and fonts keep their own terms | https://github.com/lemomo-ai/lemo-opuscar | None for your own films | Not legal advice. Selling the guides, or running them as a service for others, needs a commercial licence. |

## Summary of open questions for the owner

1. Remotion: is a self-run automated render pipeline within the Free License? Re-check on Remotion 5.0.
2. ffmpeg: which host build is installed (libx264 means GPL), and which ffmpeg the render image's compositor carries.
3. ElevenLabs: CLOSED 2026-11-03: the 35 generated SFX and music clips were removed.
4. Chess glyphs: confirm they are original work.
5. chroma-js: drop from the render image, or read its licence. (`@remotion/shapes`, `@remotion/paths` stay: the TSX path imports them.)
6. Run one npm licence report to close the "other packages" row.

## MIT notice (yt-kit, ported from claude-faceless-shorts-creator)

MIT License

Copyright (c) 2026 Hasan Aboul Hasan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
