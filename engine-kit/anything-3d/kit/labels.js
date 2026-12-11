// Part names the app can translate. Call label(id, "English words") while you build the film (before window.READY) and use
// what it returns, on screen and in window.TEXTS(t). The app keeps the English names; a film made again in another language
// gets its translated words from ./labels.json, and this returns them instead.
const ID = /^[a-z0-9_-]{1,40}$/;
const given = await fetch("./labels.json").then((r) => (r.ok ? r.json() : {}), () => ({})).catch(() => ({}));
const seen = {};
Object.defineProperty(window, "APP_LABELS", { get: () => ({ ...seen }), configurable: false });

/** The words to show for part `id`: the translation when this film has one, else `english`. */
export function label(id, english) {
  if (typeof id !== "string" || !ID.test(id)) throw new Error(`label(id, words): the id is small letters, numbers, - and _ (at most 40), not "${id}".`);
  seen[id] = String(english);
  const t = given && typeof given === "object" ? given[id] : undefined;
  return typeof t === "string" && t.trim() && t.length <= 200 ? t.trim() : String(english);
}
