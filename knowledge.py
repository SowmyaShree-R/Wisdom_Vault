import re
import logging
from summarizer import summarize
from translation import translate_english
from clarify import Clarification, amendments
from functools import lru_cache
from pathlib import Path
from threading import Lock

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field
from tokenizers import Tokenizer

app = FastAPI()
folder = Path(__file__).resolve().parent / ".runtime" / "e5"
lock = Lock()


class Input(BaseModel):
    text: str = Field(min_length=1, max_length=30000)
    previous: list[str] = Field(default_factory=list, max_length=60)


@lru_cache(maxsize=1)
def load():
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    tokenizer.enable_truncation(max_length=128)
    tokenizer.enable_padding(pad_id=1, pad_token="<pad>")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    session = ort.InferenceSession(str(folder / "model.onnx"), opts, providers=["CPUExecutionProvider"])
    return tokenizer, session


def embed(texts):
    tokenizer, session = load()
    outputs = []
    for i in range(0, len(texts), 12):
        enc = tokenizer.encode_batch(["query: " + t for t in texts[i:i+12]])
        ids = np.array([e.ids for e in enc], dtype=np.int64)
        mask = np.array([e.attention_mask for e in enc], dtype=np.int64)
        args = dict(input_ids=ids, attention_mask=mask, token_type_ids=np.zeros_like(ids))
        hidden = session.run(None, {k.name: args[k.name] for k in session.get_inputs()})[0]
        pooled = (hidden * mask[..., None]).sum(axis=1) / mask.sum(axis=1, keepdims=True)
        outputs.append(pooled / np.linalg.norm(pooled, axis=1, keepdims=True))
    return np.vstack(outputs)



def normalized(value):
    return " ".join(re.findall(r"[^\W_]+", value.casefold()))


def clean(value):
    return re.sub(r"\s+", " ", value).strip(" •-\t")


def quantities(value):
    return set(re.findall(r"\d+(?:[.,]\d+)?", value))


def grounded_point(heading, point, source, checks):
    """Screen for common unsupported elaborations in English craft tutorials."""
    lower = source.casefold()
    if "layers" not in lower and re.search(r"\bin (?:multiple )?layers\b", point, re.I):
        point = re.sub(r"\s+in (?:multiple )?layers\b", "", point, flags=re.I)
        checks.append("Confirm the number of layers. The account does not specify multiple coats.")
    if heading.lower() in ("completion cues", "signs of completion", "readiness"):
        # Omit inferred sensory tests when the contributor never described them.
        markers = ("stops", "consistency", "smooth", "uniform", "firm", "sticky",
                   "bubbles", "dry", "hard", "shiny", "opaque", "golden", "crisp")
        if any(re.search(r"\b"+word+r"\b", point, re.I) and word not in lower for word in markers):
            checks.append("An inferred completion cue was omitted. Confirm how to recognise the finished result.")
            return ""
    if heading.lower() in ("variations", "design variations", "styles"):
        # Keep named alternatives separate from procedural instructions.
        name = re.split(r"\s+(?:using|created by|achieved|made by|by applying|with)\s+", point,
                        maxsplit=1, flags=re.I)[0].strip()
        if name and name != point and len(name.split()) <= 7:
            return name
    return point


def prepare(result, source):
    """Separate generated prose from source evidence and flag weak matches."""
    checks, groups, gaps = [], {}, []
    seen = set()
    overview = clean(result["overview"])
    category = clean(result["category"])
    title = clean(result["title"])
    if not overview or not category or not title:
        raise ValueError("Missing summary fields")
    numbers = quantities(source)
    if quantities(overview + " " + title + " " + category) - numbers:
        checks.append("The heading or overview contains a number absent from the source. Check before sharing.")
    food = any(k in category.lower() for k in ("food", "recipe", "culinary", "cooking"))
    primary = [("Ingredients" if food else "Materials", "materials"),
               ("Equipment" if food else "Tools", "tools"),
               ("Preparation" if food else "Process", "steps")]
    structured = [dict(heading=h, points=result.get(k, [])) for h, k in primary]
    for section in structured + result["sections"]:
        heading = clean(section["heading"])
        if not heading:
            continue
        for raw in section["points"]:
            point = grounded_point(heading, clean(raw), source, checks)
            key = normalized(point)
            if not key or key in seen:
                continue
            if quantities(point) - numbers:
                checks.append("A quantity in " + heading + " was omitted because it does not occur in the source.")
                continue
            # Require a matched action and layer for nail curing times, even if
            # the same number occurs elsewhere in the tutorial.
            if "nail" in source.lower() and "cur" in point.lower():
                for match in list(re.finditer(r"\b(\d+(?:\.\d+)?)\s*(seconds?|minutes?|secs?|mins?)\b", point, re.I)):
                    layer = re.search(r"base coat|base colou?r|top coat|design|blooming gel", point, re.I)
                    target = layer[0].lower().replace("colour", "color") if layer else ""
                    context = source.lower().replace("colour","color")
                    pattern = r"(?:cur\w*[^.!?]{0,40}" + re.escape(target) + r"|" + re.escape(target) + r"[^.!?]{0,25}cur\w*)[^.!?]{0,22}\b" + re.escape(match[0].lower())
                    if not target or not re.search(pattern,context):
                        point = re.sub(r"(?:\s+for)?\s*(?:about\s+|approximately\s+)?"+re.escape(match[0]),"",point).strip()
                        checks.append("Check curing duration for " + (target or "the design") + ". The source was unclear.")
            if len(point) > 350 or (len(point)>130 and point.casefold() in source.casefold()):
                checks.append("A long source passage was excluded from " + heading + ". Check this section.")
                continue
            if normalized(point) in seen:
                continue
            seen.add(normalized(point))
            groups.setdefault(heading, []).append(point)
    for item in result["questions"]:
        question = clean(item["question"])
        if question and not any(g["question"].casefold()==question.casefold() for g in gaps):
            gaps.append(dict(topic=clean(item["topic"]) or "Clarification",question=question))
    return dict(title=title, overview=overview, category=category, groups=groups, gaps=gaps,
                checks=list(dict.fromkeys(checks)), similar=[], engine="Qwen3 4B")


def analyze(data):
    text=data.text.strip()
    lines = [s.strip() for s in re.split(r"(?<=[.!?।。！？])\s+|\n+", text) if s.strip()]
    if not lines or len(lines)>400:
        raise HTTPException(422, "Use a nonempty transcript with up to 400 sentences.")
    result = prepare(summarize(text), text)
    if len(set(lines)) != len(lines):
        result["checks"].append("Repeated sentences detected. Check playback.")
    if len(text)<100:
        result["checks"].append("Short account. Confirm context with the contributor.")
    # Suggest source passages as a navigation aid, not as verification of claims.
    passages = []
    for line in dict.fromkeys(lines):
        while len(line)>300:
            end=line.rfind(" ",140,300)
            if end<0:
                end=300
            passages.append(line[:end])
            line=line[end:].strip()
        if line:
            passages.append(line)
    prompts = [result["overview"]] + [" ".join(v) for v in result["groups"].values()]
    vectors=embed(passages)
    scores=embed(prompts) @ vectors.T
    matches_by_quote = {}
    for heading, row in zip(["Overview", *result["groups"]], scores):
        matches_by_quote.setdefault(passages[int(row.argmax())], []).append(heading)
    result["evidence"] = {" · ".join(names): quote for quote, names in matches_by_quote.items()}
    if data.previous:
        matches=embed([s[:600] for s in data.previous]) @ embed([text[:600]])[0]
        result["similar"]=[int(i) for i in matches.argsort()[::-1][:3] if matches[i]>.93]
    return result


@app.post("/api/analyze")
def process(data: Input, request: Request):
    if request.headers.get("x-vault-analysis") != "1":
        raise HTTPException(415)
    with lock:
        try:
            return analyze(data)
        except HTTPException:
            raise
        except Exception as exc:
            logging.error("Local summary failure: %s", type(exc).__name__)
            raise HTTPException(503, "Summary generation failed. Your source is unchanged. Check the local model and retry.") from exc


class Translation(BaseModel):
    text: str = Field(min_length=1, max_length=30000)
    language: str = Field(pattern="^(kn|ta|te|hi|ml|bn|mr|gu)$")


@app.post("/api/analyze/translate")
def translate(data: Translation, request: Request):
    if request.headers.get("x-vault-analysis") != "1":
        raise HTTPException(415)
    if not data.text.strip() or "[Review audio " in data.text:
        raise HTTPException(422, "Resolve unclear passages before translating.")
    with lock:
        try:
            translated = translate_english(data.text, data.language)
            return dict(text=translated, numbersChanged=quantities(data.text)!=quantities(translated))
        except Exception as exc:
            raise HTTPException(503, "Translation failed. Your original is unchanged.") from exc


@app.post("/api/analyze/clarify")
def clarify(data: Clarification, request: Request):
    if request.headers.get("x-vault-analysis") != "1":
        raise HTTPException(415)
    with lock:
        try:
            return {"changes": amendments(data)}
        except Exception as exc:
            logging.error("Clarification preview failed: %s", type(exc).__name__)
            raise HTTPException(503, "Could not prepare an AI preview.") from exc


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8012)
