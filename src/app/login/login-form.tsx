"use client";

import { Eye, EyeOff } from "lucide-react";
import { useActionState, useState } from "react";
import { focusRing } from "@/ui/lib/cn";
import { Button } from "@/ui/primitives/button";
import { Input } from "@/ui/primitives/input";
import { Label } from "@/ui/primitives/label";
import { Field } from "@/ui/auth/field";
import { loginAction, type LoginState } from "./actions";

// One form for both steps. When the password is right but a second factor is needed, the server answers needCode and the
// same form shows a code field; username and password stay in component state (controlled inputs) and are resubmitted.
export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {});
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  return (
    <form action={action} className="flex w-full flex-col gap-5">
      <input type="hidden" name="next" value={next} />
      <Field label="Email" id="login-username" name="username" type="email" autoComplete="email" required value={username} onChange={(e) => setUsername(e.target.value)} />
      <div className="flex flex-col gap-2">
        <Label htmlFor="login-password" className="text-body text-text">
          Password
        </Label>
        <div className="relative">
          <Input
            id="login-password"
            name="password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="min-h-11 sm:min-h-11 pr-11"
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide secret" : "Show secret"}
            className={`absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-control text-muted hover:text-text ${focusRing}`}
          >
            {showPassword ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          </button>
        </div>
      </div>
      {state.needCode ? (
        <Field label="Authentication or recovery code" id="login-code" name="code" autoComplete="one-time-code" required autoFocus />
      ) : null}
      {state.error ? (
        <p role="alert" className="m-0 text-body text-pill-negative-ink">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" loading={pending} className="min-h-11 sm:min-h-11 w-full">
        Sign in
      </Button>
      <p className="m-0 text-center text-small text-faint">2FA verification code supported when required.</p>
    </form>
  );
}
