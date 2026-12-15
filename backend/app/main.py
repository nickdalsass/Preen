from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Cookie, Depends, FastAPI, HTTPException, Response
from pydantic import BaseModel, Field
from pymysql.connections import Connection
from pymysql.err import IntegrityError

from app.auth import (
    COOKIE,
    clear_session_cookie,
    create_session,
    current_user,
    hash_password,
    require_admin,
    revoke_session,
    set_session_cookie,
    verify_password,
)
from app.database import get_db, init_db
from app.generate import call_vllm, reject_raw_pii


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(title="Preen", lifespan=lifespan)


class LoginBody(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


class CreateUserBody(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=8)
    role: str = Field(default="user", pattern="^(user|admin)$")


class GenerateBody(BaseModel):
    scrubbed: str = Field(min_length=1, max_length=20000)


class SaveResultBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=20000)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/generate")
def generate(
    body: GenerateBody,
    _user: Annotated[dict, Depends(current_user)],
):
    reject_raw_pii(body.scrubbed)
    return {"generated": call_vllm(body.scrubbed)}


@app.get("/results")
def list_results(
    user: Annotated[dict, Depends(current_user)],
    conn: Annotated[Connection, Depends(get_db)],
):
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, title, content, created_at
            FROM saved_sheets
            WHERE user_id = %s
            ORDER BY created_at DESC, id DESC
            """,
            (user["id"],),
        )
        return cur.fetchall()


@app.post("/results", status_code=201)
def create_result(
    body: SaveResultBody,
    user: Annotated[dict, Depends(current_user)],
    conn: Annotated[Connection, Depends(get_db)],
):
    title = body.title.strip()
    if not title:
        raise HTTPException(422, "title cannot be blank")
    reject_raw_pii(title)
    reject_raw_pii(body.content)
    with conn.cursor() as cur:
        cur.execute(
            "INSERT INTO saved_sheets (user_id, title, content) VALUES (%s, %s, %s)",
            (user["id"], title, body.content),
        )
        rid = cur.lastrowid
        cur.execute(
            "SELECT id, title, content, created_at FROM saved_sheets WHERE id = %s",
            (rid,),
        )
        return cur.fetchone()


@app.get("/results/{result_id}")
def get_result(
    result_id: int,
    user: Annotated[dict, Depends(current_user)],
    conn: Annotated[Connection, Depends(get_db)],
):
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, title, content, created_at
            FROM saved_sheets
            WHERE id = %s AND user_id = %s
            """,
            (result_id, user["id"]),
        )
        row = cur.fetchone()
    if not row:
        raise HTTPException(404, "result not found")
    return row


@app.delete("/results/{result_id}")
def delete_result(
    result_id: int,
    user: Annotated[dict, Depends(current_user)],
    conn: Annotated[Connection, Depends(get_db)],
):
    with conn.cursor() as cur:
        cur.execute(
            "DELETE FROM saved_sheets WHERE id = %s AND user_id = %s",
            (result_id, user["id"]),
        )
        if cur.rowcount == 0:
            raise HTTPException(404, "result not found")
    return {"ok": True}


@app.post("/login")
def login(
    body: LoginBody,
    response: Response,
    conn: Annotated[Connection, Depends(get_db)],
):
    with conn.cursor() as cur:
        cur.execute(
            "SELECT id, email, role, password_hash FROM users WHERE email = %s",
            (body.email.lower(),),
        )
        user = cur.fetchone()
    if not user or not verify_password(user["password_hash"], body.password):
        raise HTTPException(401, "invalid email or password")
    sid = create_session(conn, user["id"])
    set_session_cookie(response, sid)
    return {"id": user["id"], "email": user["email"], "role": user["role"]}


@app.post("/logout")
def logout(
    response: Response,
    conn: Annotated[Connection, Depends(get_db)],
    session: Annotated[str | None, Cookie(alias=COOKIE)] = None,
):
    if session:
        revoke_session(conn, session)
    clear_session_cookie(response)
    return {"ok": True}


@app.get("/me")
def me(user: Annotated[dict, Depends(current_user)]):
    return user


@app.get("/users")
def list_users(
    _admin: Annotated[dict, Depends(require_admin)],
    conn: Annotated[Connection, Depends(get_db)],
):
    with conn.cursor() as cur:
        cur.execute("SELECT id, email, role FROM users ORDER BY id")
        return cur.fetchall()


@app.post("/users", status_code=201)
def create_user(
    body: CreateUserBody,
    _admin: Annotated[dict, Depends(require_admin)],
    conn: Annotated[Connection, Depends(get_db)],
):
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO users (email, password_hash, role) VALUES (%s, %s, %s)",
                (body.email.lower(), hash_password(body.password), body.role),
            )
            uid = cur.lastrowid
    except IntegrityError:
        raise HTTPException(409, "email already exists")
    return {"id": uid, "email": body.email.lower(), "role": body.role}


@app.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    admin: Annotated[dict, Depends(require_admin)],
    conn: Annotated[Connection, Depends(get_db)],
):
    if user_id == admin["id"]:
        raise HTTPException(400, "cannot delete yourself")
    with conn.cursor() as cur:
        cur.execute("DELETE FROM users WHERE id = %s", (user_id,))
        if cur.rowcount == 0:
            raise HTTPException(404, "user not found")
    return {"ok": True}
