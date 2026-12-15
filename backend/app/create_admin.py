"""Create the first admin: python -m app.create_admin"""

import getpass
import sys

from app.auth import hash_password
from app.database import connect, init_db


def main() -> None:
    init_db()
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
            if cur.fetchone():
                print("An admin account already exists.", file=sys.stderr)
                sys.exit(1)
    finally:
        conn.close()

    email = input("Admin email: ").strip().lower()
    if not email or "@" not in email:
        print("Need a valid email", file=sys.stderr)
        sys.exit(1)
    password = getpass.getpass("Password: ")
    if len(password) < 8:
        print("Password must be at least 8 characters", file=sys.stderr)
        sys.exit(1)
    confirm = getpass.getpass("Confirm: ")
    if password != confirm:
        print("Passwords do not match", file=sys.stderr)
        sys.exit(1)

    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", (email,))
            if cur.fetchone():
                print("That email already exists", file=sys.stderr)
                sys.exit(1)
            cur.execute(
                "INSERT INTO users (email, password_hash, role) VALUES (%s, %s, 'admin')",
                (email, hash_password(password)),
            )
        print(f"Admin {email} created.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()
