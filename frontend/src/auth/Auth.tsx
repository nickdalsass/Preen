import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, Eye, EyeOff } from "lucide-react";

type User = { id: number; email: string; role: string };

type Props = {
  onBack: () => void;
  onLogin: (user: User) => void;
};

function Auth({ onBack, onLogin }: Props) {
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get("email") || "");
    const password = String(fd.get("password") || "");

    setBusy(true);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        setError("Invalid email or password");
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
      <h1 className="auth-title">Log in</h1>
      <p className="auth-sub">Welcome back! Log in to start scrubbing.</p>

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
              autoComplete="current-password"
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
        {error && <p className="auth-error">{error}</p>}
        <button type="submit" className="btn auth-submit" disabled={busy}>
          {busy ? "…" : "Log in"}
        </button>
      </form>
    </div>
  );
}

export default Auth;
