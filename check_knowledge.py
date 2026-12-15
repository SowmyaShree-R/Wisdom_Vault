"""Run offline with the model installed. Optionally pass a pasted WisdomVault export."""
import re
import sys
from pathlib import Path
from fastapi.testclient import TestClient
from knowledge import app, prepare
from summarizer import shutdown

example = """Welcome to this tutorial. The clear blooming gel makes colour spread into soft
patterns on the nail. First I apply the base coat and cure it. I chose a white base colour
and cured it for 60 seconds. I apply blooming gel and use a dotting tool to place dots of
coloured polish. Once they spread into the shape I want I cure the design in a UV LED lamp.
I seal the design with top coat. For a marble effect I draw lines with three colours.
Please like and subscribe."""

def verify(data, source):
    assert data["engine"] and data["similar"] == [0]
    assert all(quote in source for quote in data["evidence"].values())
    assert "nail" in data["category"].lower(), data["category"]
    points = data["groups"]
    materials = next(v for k,v in points.items() if "material" in k.lower())
    tools = next(v for k,v in points.items() if "tool" in k.lower())
    assert any("gel" in m.lower() for m in materials)
    assert any("dotting" in m.lower() for m in tools)
    assert all(len(s.split()) < 12 for s in materials + tools)
    assert not any("community" in q["question"].lower() for q in data["gaps"])
    result = " ".join([data["overview"],*(p for group in points.values() for p in group)])
    assert not re.search("subscribe|welcome|hope you understood",result,re.I)
    assert data["overview"] not in source
    assert len(result)<len(source)
    durations = [step.lower() for step in points["Process"] if "60" in step]
    assert durations and all("white" in step or "base color" in step or "base colour" in step for step in durations)
    assert "in layers" not in result.lower()
    assert "blooming stops" not in result.lower()
    assert data["gaps"]

if __name__ == "__main__":
    source = example
    if len(sys.argv)>1:
        source=max(Path(sys.argv[1]).read_text(encoding="utf-8-sig").splitlines(),key=len)
    if len(sys.argv)>2:
        import json
        verify(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8-sig")),source)
        print("Live response passed checks.")
        sys.exit()
    with TestClient(app) as client:
        try:
            response=client.post("/api/analyze",headers={"X-Vault-Analysis":"1"},
                                 json={"text":source,"previous":[source[:600]]})
            response.raise_for_status()
            summary=response.json()
            print({k:v for k,v in summary.items() if k!="evidence"})
            verify(summary,source)
        finally:
            shutdown()
    probe = prepare(dict(overview="Example",category="Test",title="Test",
                         sections=[dict(heading="Materials",points=["Clay","Clay","23 cups"])],
                         questions=[]),"Use clay.")
    assert probe["groups"]["Materials"]==["Clay"] and probe["checks"]
    print("Quality, source, duplicate, gap and quantity checks passed.")
