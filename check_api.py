import os
import tempfile
from pathlib import Path
from fastapi.testclient import TestClient

with tempfile.TemporaryDirectory() as directory:
    os.environ["DATABASE_URL"] = "sqlite:///" + (Path(directory) / "test.db").as_posix()
    import backend as b
    with TestClient(b.app) as client:
        alice = dict(name="alice", password="test-password")
        assert client.get("/api/admin/users").status_code == 401
        assert client.post("/api/register", json=dict(alice, admin=True)).status_code == 422
        assert client.post("/api/register", json=alice).json()["admin"] is False
        assert client.get("/api/admin/users").status_code == 403
        assert client.post("/api/drafts", json={"body":"private"}).status_code == 200
        token = client.cookies["vault_session"]
        assert client.post("/api/logout", json={}).is_success
        assert client.get("/api/drafts",headers={"cookie":"vault_session="+token}).status_code == 401
        assert client.post("/api/register", json=dict(alice,name="bob")).is_success
        assert client.get("/api/drafts").json()==[]
        with b.engine.begin() as conn:
            conn.execute(b.users.update().where(b.users.c.name=="bob").values(admin=True))
        assert len(client.get("/api/admin/users").json())==2
        assert client.post("/api/login", json=alice).is_success
        assert client.get("/api/drafts").json()[0]["body"]=="private"
    b.engine.dispose()
print("Account, role and draft privacy checks passed")
