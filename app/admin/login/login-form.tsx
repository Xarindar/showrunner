"use client";

import { useActionState } from "react";
import { LogIn } from "lucide-react";
import { loginAction, type LoginState } from "./actions";
import { Notification } from "@/components/ui/notifications";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

const initialState: LoginState = {};

export function LoginForm() {
  const [state, action, pending] = useActionState(loginAction, initialState);

  return (
    <Card action={action} className="login-card" as="form" bodyClassName="form-grid">
      <h1 className="ui-title-lg ui-title-tight">Sign in</h1>

      {state.error ? <Notification tone="danger" eventKey={state}>{state.error}</Notification> : null}

      <div className="field">
        <label htmlFor="username">Username</label>
        <input id="username" name="email" type="text" autoComplete="username" required />
      </div>

      <div className="field">
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>

      <Button aria-busy={pending} type="submit" disabled={pending}>
        <LogIn size={18} />
        Sign in
      </Button>
    </Card>);

}
