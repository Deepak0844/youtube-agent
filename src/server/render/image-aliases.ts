const REF = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,255}$/; // a plain tag: no digest, so it can be given to `docker tag`

/** The film images are built as aistudio-*:dev, but .env may run them under another name (an older install). Each pair
 *  here is a tag to add after a build, so the app always runs the image that was just built. */
export function filmImageAliases(envText: string): Array<{ built: string; alias: string }> {
  const out: Array<{ built: string; alias: string }> = [];
  for (const [key, built] of [["MANGO_RENDER_IMAGE", "aistudio-mango-render:dev"], ["MANGO_SOUND_IMAGE", "aistudio-mango-sound:dev"]] as const) {
    const alias = new RegExp(`^${key}=(\\S+)\\s*$`, "m").exec(envText)?.[1];
    if (alias && alias !== built && REF.test(alias)) out.push({ built, alias });
  }
  return out;
}
