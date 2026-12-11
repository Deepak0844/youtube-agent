// A film made again in another language whose page the AI wrote (Anything in 3D): the page keeps the main film's time, and
// the app moves it to the new voice from outside. page-warp.json is { anchors: [[newSeconds, oldSeconds], ...] }.
// warpWindow runs inside the page (page.evaluate), so it uses no name from outside itself.

/** Wraps window.DUR, EV, render and TEXTS of a ready page so they speak the new voice's time. Once only. */
export function warpWindow(win, anchors) {
  const FORM = 'page-warp.json is { anchors: [[newSeconds, oldSeconds], ...] }: at least two pairs, both ascending, at most 400.';
  const finite = (x) => typeof x === 'number' && Number.isFinite(x);
  const ok = Array.isArray(anchors) && anchors.length >= 2 && anchors.length <= 400 &&
    anchors.every((p) => Array.isArray(p) && p.length === 2 && p.every(finite)) &&
    anchors.every((p, i) => i === 0 || (p[0] > anchors[i - 1][0] && p[1] > anchors[i - 1][1]));
  if (!ok) throw new Error(FORM);
  if (win.APP_WARPED) return;
  const map = (t, from, to) => {
    let i = 1;
    while (i < anchors.length - 1 && t > anchors[i][from]) i++;
    if (t < anchors[0][from]) return anchors[0][to] + (t - anchors[0][from]);
    const last = anchors[anchors.length - 1];
    if (t > last[from]) return last[to] + (t - last[from]);
    const [a0, b0] = [anchors[i - 1][from], anchors[i][from]];
    return anchors[i - 1][to] + ((t - a0) / (b0 - a0)) * (anchors[i][to] - anchors[i - 1][to]);
  };
  const toOld = (t) => map(t, 0, 1), toNew = (t) => map(t, 1, 0);
  const render = win.render, texts = win.TEXTS;
  win.DUR = toNew(win.DUR);
  win.EV = (win.EV || []).map((e) => ({ ...e, t: toNew(e.t), ...(e.t1 === undefined ? {} : { t1: toNew(e.t1) }) }));
  win.render = (T, ...rest) => { win.APP_VOICE_T = T; return render(toOld(T), ...rest); };
  if (typeof texts === 'function') win.TEXTS = (T) => texts(toOld(T));
  win.APP_WARPED = true;
}
