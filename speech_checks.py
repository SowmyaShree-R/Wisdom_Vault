"""Speech-only language votes and cross-segment repetition checks."""
from collections import Counter
from difflib import SequenceMatcher
import unicodedata

import numpy as np

LANGUAGES = ("en", "te", "hi", "ta", "kn", "ml", "bn", "mr", "gu")


def detect(engine, audio, spans, report):
    voiced = np.concatenate([audio[s["start"]:s["end"]] for s in spans])
    # Non-overlapping windows near the beginning, middle and end of speech.
    count = max(1, min(3, len(voiced) // (6 * 16000)))
    length = min(len(voiced) // count, 20 * 16000)
    scores = Counter()
    votes = []
    for i, start in enumerate(np.linspace(0, len(voiced)-length, count, dtype=int)):
        report(dict(stage=f"Checking spoken language · {i+1}/{count}"))
        best, probability, distribution = engine.detect_language(audio=voiced[start:start+length])
        votes.append(best)
        scores.update(dict(distribution) or {best:probability})
    ranked = scores.most_common()
    best, score = ranked[0]
    return dict(language=best, samples=count, votes=votes,
                alternatives=[code for code,_ in ranked if code in LANGUAGES][:3],
                uncertain=score/count < .65 or len(set(votes))>1 or best not in LANGUAGES)


def repeated_segments(parts):
    # Keep combining marks in South Asian scripts and ignore punctuation.
    words = [" ".join("".join(c if unicodedata.category(c)[0] in "LMN" else " "
                     for c in unicodedata.normalize("NFC", p["text"].casefold())).split())
             for p in parts]
    flagged = set()
    for i in range(2,len(words)):
        window = words[i-2:i+1]
        if min(map(len,window)) < 6:
            continue
        if all(SequenceMatcher(None, window[1], item, autojunk=False).ratio() >= .86
               for item in (window[0],window[2])):
            flagged.update(range(i-2,i+1))
    return flagged


def retry_ranges(parts, is_loop):
    bad = repeated_segments(parts)
    bad.update(i for i,p in enumerate(parts) if is_loop(p["text"]))
    result = []
    for i, part in enumerate(parts):
        if i not in bad:
            result.append((False,part))
        elif result and result[-1][0] and part["start"]-result[-1][1]["end"] <= .6:
            result[-1][1]["end"] = max(part["end"],result[-1][1]["end"])
        else:
            result.append((True,dict(part)))
    return result
