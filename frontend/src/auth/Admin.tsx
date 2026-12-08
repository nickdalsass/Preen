import { useEffect, useState } from "react";
import type { FormEvent } from "react";

type UserRow = { id: number; email: string; role: string };

type Props = {
  me: UserRow;
};

function Admin({ me }: Props) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [error, setError] = useState("");

  async function load() {
    const res = await fetch("/api/users", { credentials: "include" });
    if (!res.ok) {
      setError("Could not load users");
      return;
    }
    setUsers(await res.json());
  }

  useEffect(() => {
    load();
  }, []);

  async function createUser(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = e.currentTarget;
    const fd = new FormData(form);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        email: String(fd.get("email") || ""),
        password: String(fd.get("password") || ""),
        role: String(fd.get("role") || "user"),
      }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.detail || "Could not create user");
      return;
    }
    form.reset();
    await load();
  }

  async function remove(id: number) {
    setError("");
    const res = await fetch(`/api/users/${id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      setError(body?.detail || "Could not delete user");
      return;
    }
    await load();
  }

  return (
    <section className="admin">
      <h2 className="admin-title">Users</h2>
      <form className="admin-form" onSubmit={createUser}>
        <label className="field">
          <span>Email</span>
          <input name="email" type="email" required />
        </label>
        <label className="field">
          <span>Password</span>
          <input name="password" type="password" minLength={8} required />
        </label>
        <label className="field">
          <span>Role</span>
          <select name="role" defaultValue="user">
            <option value="user">user</option>
            <option value="admin">admin</option>
          </select>
        </label>
        <button type="submit" className="btn">
          Create user
        </button>
      </form>
      {error && <p className="auth-error">{error}</p>}
      <ul className="user-list">
        {users.map((u) => (
          <li key={u.id}>
            <span>
              {u.email} <em>({u.role})</em>
            </span>
            {u.id !== me.id && (
              <button type="button" className="btn-text" onClick={() => remove(u.id)}>
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default Admin;
