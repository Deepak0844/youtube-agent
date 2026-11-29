// Runs INSIDE the render container only (src/server/providers/renderer/thumbnail-container.ts starts it): node as a
// non-root user, --network none, read-only root, this kit mounted read-only at /opt/render/kit.
// usage: node /opt/render/kit/render-entry.mjs <inDir> <outFile>
// Draws the 1280x720 thumbnail card, ONE png at <outFile>. <inDir> (read-only) holds props.json (title, seed, optional
// src = a staged picture in <inDir>), built on the host, and is served as the public dir.
// ESM import ignores NODE_PATH; createRequire honours it (/opt/render/node_modules in the image).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const { bundle } = require("@remotion/bundler");
const { renderStill, selectComposition } = require("@remotion/renderer");

const [inDir, outArg, ...extra] = process.argv.slice(2);
if (!inDir || !outArg || !path.isAbsolute(inDir) || !path.isAbsolute(outArg) || extra.length > 0) {
  throw new Error("usage: render-entry.mjs <abs inDir> <abs out>");
}
const nodePath = (process.env.NODE_PATH ?? "").split(path.delimiter).filter(Boolean);
const inputProps = JSON.parse(readFileSync(path.join(inDir, "props.json"), "utf8"));

const serveUrl = await bundle({
  entryPoint: path.join(import.meta.dirname, "index.ts"),
  rootDir: "/opt/render",
  outDir: "/tmp/bundle", // the only writable places are /tmp (tmpfs) and the out dir
  publicDir: inDir,
  enableCaching: false,
  webpackOverride: (c) => ({
    ...c,
    resolve: { ...c.resolve, modules: [...(c.resolve?.modules ?? ["node_modules"]), ...nodePath] },
    resolveLoader: { ...c.resolveLoader, modules: [...(c.resolveLoader?.modules ?? ["node_modules"]), ...nodePath] },
  }),
});

const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE;
const chromiumOptions = { gl: "swangle", disableWebSecurity: false, ignoreCertificateErrors: false };
const composition = await selectComposition({ serveUrl, id: "thumbnail", inputProps, browserExecutable, chromiumOptions });
// One still at the frame after the headline's pop-in. The composition must be the 1280x720 card the host asked for.
if (composition.width !== 1280 || composition.height !== 720 || composition.fps !== 30 || composition.durationInFrames < 31) throw new Error("the thumbnail composition does not match 1280x720");
await renderStill({ composition, serveUrl, frame: 30, output: outArg, imageFormat: "png", inputProps, browserExecutable, chromiumOptions, overwrite: true });
console.log("PROGRESS 100");
