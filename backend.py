import hashlib
import os
import secrets
import sys
import time

import sqlalchemy as db
from sqlalchemy.exc import IntegrityError
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field, ConfigDict

engine = db.create_engine(os.getenv("DATABASE_URL", "sqlite:///vault.db"))
schema = db.MetaData()
users = db.Table("profiles", schema,
    db.Column("name", db.String(32), primary_key=True),
    db.Column("password_hash", db.Text, nullable=False),
    db.Column("admin", db.Boolean, nullable=False, default=False))
sessions = db.Table("sessions", schema,
    db.Column("digest", db.String(64), primary_key=True),
    db.Column("owner", db.ForeignKey("profiles.name"), nullable=False),
    db.Column("expires", db.BigInteger, nullable=False))
drafts = db.Table("drafts", schema,
    db.Column("id", db.Integer, primary_key=True),
    db.Column("owner", db.ForeignKey("profiles.name"), nullable=False),
    db.Column("body", db.Text, nullable=False))
schema.create_all(engine)
app = FastAPI()
hasher = PasswordHasher()
ttl = 86400

class Account(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(pattern=r"^[A-Za-z0-9_]{3,32}$")
    password: str = Field(min_length=10, max_length=128)

class Draft(BaseModel):
    body: str = Field(min_length=1, max_length=20000)

@app.middleware("http")
async def local_api(request: Request, call_next):
    if request.method == "POST" and request.headers.get("content-type") != "application/json":
        return Response(status_code=415)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    return response

def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()

def key(request):
    return digest(request.cookies.get("vault_session", ""))

def current(conn, request, required=True):
    row = conn.execute(db.select(users.c.name, users.c.admin).select_from(
        users.join(sessions)).where(sessions.c.digest == key(request),
        sessions.c.expires > time.time())).mappings().first()
    if not row and required:
        raise HTTPException(401, "Please sign in again.")
    return dict(row) if row else None

@app.get("/api/me")
def me(request: Request):
    with engine.connect() as conn:
        return current(conn, request, False)

@app.post("/api/register")
@app.post("/api/login")
def authenticate(account: Account, request: Request, response: Response):
    name = account.name.lower()
    with engine.begin() as conn:
        if request.url.path == "/api/register":
            try:
                conn.execute(users.insert().values(name=name,
                    password_hash=hasher.hash(account.password)))
            except IntegrityError:
                raise HTTPException(409, "Username taken.")
        row = conn.execute(users.select().where(users.c.name == name)).first()
        try:
            if not row or not hasher.verify(row.password_hash, account.password):
                raise HTTPException(401, "Invalid username or password.")
        except VerifyMismatchError:
            raise HTTPException(401, "Invalid username or password.")
        token = secrets.token_urlsafe(32)
        conn.execute(sessions.delete().where(db.or_(sessions.c.digest == key(request),
            sessions.c.expires <= time.time())))
        conn.execute(sessions.insert().values(digest=digest(token), owner=name,
            expires=int(time.time()) + ttl))
        response.set_cookie("vault_session", token, max_age=ttl, httponly=True,
            samesite="strict", secure=os.getenv("COOKIE_SECURE") == "1")
        return dict(name=name, admin=row.admin)

@app.post("/api/logout")
def logout(request: Request, response: Response):
    with engine.begin() as conn:
        conn.execute(sessions.delete().where(sessions.c.digest == key(request)))
    response.delete_cookie("vault_session")
    return True

@app.get("/api/admin/users")
def directory(request: Request):
    with engine.connect() as conn:
        if not current(conn, request)["admin"]:
            raise HTTPException(403)
        return [dict(r) for r in conn.execute(db.select(users.c.name, users.c.admin)).mappings()]

@app.post("/api/drafts")
def save(draft: Draft, request: Request):
    with engine.begin() as conn:
        owner = current(conn, request)["name"]
        if not draft.body.strip():
            raise HTTPException(422, "Empty draft.")
        result = conn.execute(drafts.insert().values(owner=owner, body=draft.body.strip()))
        return {"id": result.inserted_primary_key[0]}

@app.get("/api/drafts")
def mine(request: Request):
    with engine.connect() as conn:
        owner = current(conn, request)["name"]
        return [dict(r) for r in conn.execute(db.select(drafts.c.id, drafts.c.body)
            .where(drafts.c.owner == owner).order_by(drafts.c.id.desc())).mappings()]

if __name__ == "__main__" and sys.argv[1:2] == ["promote"]:
    with engine.begin() as conn:
        if not conn.execute(users.update().where(users.c.name == sys.argv[2].lower())
                            .values(admin=True)).rowcount:
            raise SystemExit("Unknown account")
