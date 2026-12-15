"""Local NLLB-200 distilled 600M, CC BY-NC 4.0, demonstration only."""
import re
from functools import lru_cache
from pathlib import Path

import ctranslate2
from tokenizers import Tokenizer

folder = Path(__file__).resolve().parent / ".runtime" / "nllb"
tags = dict(kn="kan_Knda", ta="tam_Taml", te="tel_Telu", hi="hin_Deva",
            ml="mal_Mlym", bn="ben_Beng", mr="mar_Deva", gu="guj_Gujr")


@lru_cache(maxsize=1)
def load():
    tokenizer = Tokenizer.from_file(str(folder / "tokenizer.json"))
    tokenizer.no_truncation()
    tokenizer.no_padding()
    translator = ctranslate2.Translator(str(folder), device="cpu", compute_type="int8", intra_threads=5)
    return translator, tokenizer


def split(text, tokenizer):
    # Prefer natural sentence boundaries and keep complete Unicode words.
    for line in re.split(r"(?<=[.!?।])\s+|\n+",text):
        if not line.strip():
            continue
        tokens=tokenizer.encode(line, add_special_tokens=False).tokens
        if len(tokens)<=320:
            yield line, tokens
        else:
            middle=line.rfind(" ",0,len(line)//2+1)
            middle=middle if middle>0 else len(line)//2
            yield from split(line[:middle], tokenizer)
            yield from split(line[middle:], tokenizer)


def translate_english(text, language):
    engine,tok=load()
    parts=[]
    for sentence,tokens in split(text,tok):
        if parts and len(parts[-1][1])+len(tokens)<125 and not (sentence.isascii() or parts[-1][0].isascii()):
            combined=parts[-1][0]+" "+sentence
            parts[-1]=(combined,tok.encode(combined,add_special_tokens=False).tokens)
        else:
            parts.append((sentence,tokens))
    indices=[i for i,(line,_) in enumerate(parts) if not line.isascii()]
    output=[s for s,_ in parts]
    for i in range(0,len(indices),6):
        batch=indices[i:i+6]
        source=[[tags[language],*parts[n][1],"</s>"] for n in batch]
        results=engine.translate_batch(source,target_prefix=[["eng_Latn"] for _ in batch],
                                       beam_size=4,max_decoding_length=440,no_repeat_ngram_size=8)
        for n,result in zip(batch,results):
            words=result.hypotheses[0][1:]
            value=tok.decode([tok.token_to_id(w) or 3 for w in words]).strip()
            if not value or len(words)>=439:
                raise ValueError("Incomplete translation")
            output[n]=value
    return " ".join(output)
