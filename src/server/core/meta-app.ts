// The owner's Meta developer app: pure format rules. No IO. Error text never contains the submitted value.
// Meta shows two pairs: the Facebook app id/secret (Facebook login) and a separate Instagram app id/secret (Instagram login).
import { stripPastedTail, type Checked } from "./google-app";

/** The Meta Graph API version every Instagram call uses. */
export const GRAPH_VERSION = "v27.0";
export const META_SECRET_NAME = "meta.app.secret";
export const IG_APP_SECRET_NAME = "meta.instagram_app.secret";

const ID_RE = /^[0-9]{10,20}$/;
const SECRET_RE = /^[0-9a-f]{32}$/i;

export function validateMetaAppId(raw: string): Checked {
  const v = raw.trim();
  return ID_RE.test(v) ? { ok: true, value: v } : { ok: false, error: "A Meta app ID is 10 to 20 digits." };
}

export function validateMetaAppSecret(raw: string): Checked {
  const v = stripPastedTail(raw);
  return SECRET_RE.test(v) ? { ok: true, value: v } : { ok: false, error: "A Meta app secret is 32 letters a-f and digits." };
}
