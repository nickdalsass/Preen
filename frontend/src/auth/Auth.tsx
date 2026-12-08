import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";

type Mode = "login" | "signup";
type User = { id: number; email: string; role: string };

type Props = {
  onBack: () => void;
  onLogin: (user: User) => void;
};

function modeFromHash(): Mode {
  return window.location.hash.slice(1) === "signup" ? "signup" : "login";
}

function Auth({ onBack, onLogin }: Props) {
  const [mode, setMode] = useState<Mode>(modeFromHash);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isLogin = mode === "login";

  function setAuthMode(next: Mode) {
    window.location.hash = next;
    setMode(next);
    setError("");
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get("email") || "");
    const password = String(fd.get("password") || "");

    if (!isLogin && password !== String(fd.get("confirm") || "")) {
      setError("Passwords do not match");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(isLogin ? "/api/login" : "/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        if (res.status === 409) setError("Email already registered");
        else if (isLogin) setError("Invalid email or password");
        else setError("Could not sign up");
        return;
      }
      onLogin(await res.json());
    } catch {
      setError("Could not reach the server");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <button type="button" className="auth-back" onClick={onBack}>
        <ArrowLeft size={18} strokeWidth={2} aria-hidden />
        Back
      </button>

      <img
        className="auth-logo"
        src="/auth-preen-duck.png"
        alt=""
        width={372}
        height={291}
      />
      <h1 className="auth-title">{isLogin ? "Log in" : "Sign up"}</h1>
      <p className="auth-sub">
        {isLogin
          ? "Welcome back! Log in to start scrubbing."
          : "Create an account to start scrubbing documents."}
      </p>

      <div className="auth-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={isLogin}
          className={isLogin ? "auth-tab active" : "auth-tab"}
          onClick={() => setAuthMode("login")}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={!isLogin}
          className={!isLogin ? "auth-tab active" : "auth-tab"}
          onClick={() => setAuthMode("signup")}
        >
          Sign up
        </button>
      </div>

      <form className="auth-form" onSubmit={handleSubmit}>
        <label className="field">
          <span>Email</span>
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label className="field">
          <span>Password</span>
          <span className="password-wrap">
            <input
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete={isLogin ? "current-password" : "new-password"}
              minLength={isLogin ? undefined : 8}
              required
            />
            <button
              type="button"
              className="password-toggle"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword((v) => !v)}
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </span>
        </label>
        {!isLogin && (
          <label className="field">
            <span>Confirm password</span>
            <span className="password-wrap">
              <input
                name="confirm"
                type={showConfirm ? "text" : "password"}
                autoComplete="new-password"
                minLength={8}
                required
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={
                  showConfirm ? "Hide confirm password" : "Show confirm password"
                }
                onClick={() => setShowConfirm((v) => !v)}
              >
                {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
          </label>
        )}
        {error && <p className="auth-error">{error}</p>}
        <button type="submit" className="btn auth-submit" disabled={busy}>
          {busy ? "…" : isLogin ? "Log in" : "Sign up"}
        </button>
      </form>
    </div>
  );
}

export default Auth;
