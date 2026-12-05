import type { IgAccountView } from "@/server/db/instagram-accounts";
import { Button } from "@/ui/primitives/button";
import { Pill } from "@/ui/primitives/pill";
import { confirmInstagramAction, connectInstagramAction, disconnectInstagramAction } from "./actions";

const IST = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
const NOTICE: Record<string, string> = {
  denied: "The login was cancelled. Nothing was connected.",
  state: "That login link expired or was already used. Try Connect again.",
  no_app: "Save the Meta app first (and the Instagram app ID for Instagram login).",
  bad_app_url: "APP_URL must be just the address, like http://localhost:3000.",
  exchange: "Meta refused the login. Check the app ID, secret and redirect address, then try again.",
  no_account: "No Instagram professional account was found on that login. Link it to a Facebook Page, or use Instagram login.",
};

export function noticeFor(q: { connected?: string; error?: string }): { ok: boolean; text: string } | null {
  if (q.connected) return { ok: true, text: `Connected ${q.connected} Instagram account${q.connected === "1" ? "" : "s"}.` };
  if (q.error) return { ok: false, text: NOTICE[q.error] ?? "Something went wrong. Try again." };
  return null;
}

export function InstagramAccounts({ accounts, hasIgApp, hasApp }: { accounts: IgAccountView[]; hasIgApp: boolean; hasApp: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      {accounts.length === 0 ? <p className="text-body text-muted">No Instagram account connected yet.</p> : null}
      <ul className="flex flex-col divide-y divide-border">
        {accounts.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="font-medium">@{a.username}</span>
              <span className="text-small text-muted">
                {a.way === "facebook" ? "Facebook login: video sent from this computer" : `Instagram login: public link, login renews before ${IST.format(a.expiresAt)}`}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {a.status === "reconnect" ? <Pill tone="warning">Reconnect needed</Pill> : a.status === "unconfirmed" ? <Pill tone="warning">Not confirmed</Pill> : <Pill tone="positive">Connected</Pill>}
              {a.status === "unconfirmed" ? (
                <form action={confirmInstagramAction}>
                  <input type="hidden" name="id" value={a.id} />
                  <Button type="submit">Confirm, post here</Button>
                </form>
              ) : null}
              <form action={disconnectInstagramAction}>
                <input type="hidden" name="id" value={a.id} />
                <Button type="submit" variant="secondary">
                  Disconnect
                </Button>
              </form>
            </div>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <form action={connectInstagramAction}>
          <input type="hidden" name="way" value="facebook" />
          <Button type="submit" disabled={!hasApp}>
            Connect with Facebook
          </Button>
        </form>
        <form action={connectInstagramAction}>
          <input type="hidden" name="way" value="instagram" />
          <Button type="submit" variant="secondary" disabled={!hasIgApp}>
            Connect with Instagram
          </Button>
        </form>
      </div>
      <p className="text-small text-faint">Use Facebook login for accounts linked to a Facebook Page. Use Instagram login for the others. Reconnect is the same button. An account a Facebook login finds can be posted to only after you confirm it.</p>
    </div>
  );
}
