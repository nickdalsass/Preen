import { useEffect, useState } from "react";
import { CircleHelp, LogOut, User } from "lucide-react";
import Auth from "./auth/Auth";
import Admin from "./auth/Admin";
import HowItWorks from "./HowItWorks";
import NerLoading from "./ner/NerLoading";
import Scrubber from "./scrub/Scrubber";
import {
  getNerStatus,
  startNer,
  stopNer,
  subscribeNer,
  type NerStatus,
} from "./ner/ner";
import { clearScrubState } from "./scrub/scrub";

type SessionUser = { id: number; email: string; role: string };
type AppTab = "scrub" | "users";

const bubbles = [
  { size: 10, top: "12%", left: "8%", duration: 18, delay: 0, path: "a" },
  { size: 18, top: "22%", left: "78%", duration: 22, delay: 2, path: "b" },
  { size: 14, top: "68%", left: "12%", duration: 20, delay: 4, path: "c" },
  { size: 26, top: "74%", left: "82%", duration: 24, delay: 1, path: "a" },
  { size: 12, top: "40%", left: "6%", duration: 16, delay: 3, path: "b" },
  { size: 20, top: "16%", left: "52%", duration: 26, delay: 5, path: "c" },
  { size: 8, top: "58%", left: "90%", duration: 14, delay: 1.5, path: "a" },
  { size: 16, top: "88%", left: "42%", duration: 19, delay: 2.5, path: "b" },
  { size: 11, top: "34%", left: "88%", duration: 21, delay: 0.8, path: "c" },
  { size: 22, top: "48%", left: "18%", duration: 23, delay: 3.5, path: "a" },
];

function viewFromHash(): "home" | "auth" | "about" {
  const hash = window.location.hash.slice(1);
  if (hash === "login" || hash === "signup") return "auth";
  if (hash === "about" || hash === "how") return "about";
  return "home";
}

function Bubbles() {
  return (
    <div className="bubbles" aria-hidden="true">
      {bubbles.map((b, i) => (
        <span
          key={i}
          className={`bubble bubble-${b.path}`}
          style={{
            width: b.size,
            height: b.size,
            top: b.top,
            left: b.left,
            animationDuration: `${b.duration}s`,
            animationDelay: `${b.delay}s`,
          }}
        />
      ))}
    </div>
  );
}

function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  const [view, setView] = useState<"home" | "auth" | "about">(viewFromHash);
  const [tab, setTab] = useState<AppTab>("scrub");
  const [nerStatus, setNerStatus] = useState<NerStatus>(getNerStatus);
  const [justLoggedIn, setJustLoggedIn] = useState(false);
  const [bootDone, setBootDone] = useState(false);

  useEffect(() => {
    fetch("/api/me", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((u) => {
        if (u) setUser(u);
      })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    function onHashChange() {
      setView(viewFromHash());
    }
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  useEffect(() => {
    return subscribeNer((s) => setNerStatus(s));
  }, []);

  useEffect(() => {
    if (user) startNer();
    else stopNer();
  }, [user]);

  function goHome() {
    window.location.hash = "";
    setView("home");
  }

  function goAuth() {
    window.location.hash = "login";
    setView("auth");
  }

  function goAbout() {
    window.location.hash = "about";
    setView("about");
  }

  function leaveAbout() {
    window.location.hash = "";
    setView("home");
  }

  function onLogin(u: SessionUser) {
    setJustLoggedIn(true);
    setUser(u);
    setTab("scrub");
    window.location.hash = "";
    setView("home");
  }

  async function logout() {
    clearScrubState();
    stopNer();
    setJustLoggedIn(false);
    setBootDone(false);
    await fetch("/api/logout", { method: "POST", credentials: "include" });
    setUser(null);
    goHome();
  }

  if (!ready) {
    return <main className="page" />;
  }

  if (user) {
    if (!bootDone) {
      return (
        <main className="page">
          <Bubbles />
          <NerLoading
            failed={nerStatus === "error"}
            welcome={justLoggedIn}
            modelReady={nerStatus === "ready"}
            onComplete={() => setBootDone(true)}
            onLogout={logout}
          />
        </main>
      );
    }

    if (view === "about") {
      return (
        <main className="page page-how">
          <Bubbles />
          <HowItWorks onBack={leaveAbout} signedIn />
        </main>
      );
    }

    return (
      <main className="page page-app">
        <Bubbles />
        <header className="app-bar">
          <div className="app-brand-wrap">
            <img
              className="app-logo"
              src="/preen-logo.png"
              alt=""
              width={419}
              height={281}
            />
            <span className="app-brand">Preen</span>
          </div>
          {user.role === "admin" && (
            <nav className="app-nav">
              <button
                type="button"
                className={tab === "scrub" ? "app-nav-btn active" : "app-nav-btn"}
                onClick={() => setTab("scrub")}
              >
                Scrub
              </button>
              <button
                type="button"
                className={tab === "users" ? "app-nav-btn active" : "app-nav-btn"}
                onClick={() => setTab("users")}
              >
                Users
              </button>
            </nav>
          )}
          <span className="app-user">{user.email}</span>
          <div className="app-bar-actions">
            <button
              type="button"
              className="btn-icon"
              onClick={goAbout}
              aria-label="How it works"
              title="How it works"
            >
              <CircleHelp size={20} strokeWidth={2} aria-hidden />
            </button>
            <button
              type="button"
              className="btn-icon"
              onClick={logout}
              aria-label="Log out"
              title="Log out"
            >
              <LogOut size={20} strokeWidth={2} aria-hidden />
            </button>
          </div>
        </header>
        <div className="app-body">
          {user.role === "admin" && tab === "users" ? (
            <Admin me={user} />
          ) : (
            <Scrubber />
          )}
        </div>
      </main>
    );
  }

  return (
    <main className={view === "about" ? "page page-how" : "page"}>
      <Bubbles />

      {view === "home" ? (
        <div className="hero">
          <img
            className="logo"
            src="/preen-logo.png"
            alt="Preen mascot: a chick doctor with soap"
            width={419}
            height={281}
          />
          <h1 className="brand">Preen</h1>
          <p className="tagline">
            Scrub away sensitive details in your browser. Transform that medical
            jargon into something your patient can actually use.
          </p>
          <div className="actions">
            <button type="button" className="btn" onClick={goAuth}>
              <User className="icon-user" size={16} strokeWidth={2} aria-hidden />
              Log in
            </button>
            <button type="button" className="btn btn-ghost" onClick={goAbout}>
              How it works
            </button>
          </div>
        </div>
      ) : view === "about" ? (
        <HowItWorks onBack={goHome} onLogin={goAuth} />
      ) : (
        <Auth onBack={goHome} onLogin={onLogin} />
      )}
    </main>
  );
}

export default App;
