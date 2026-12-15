import numpy as np
from speech_checks import detect, retry_ranges, repeated_segments

class Engine:
    def __init__(self):
        self.seen=[]
    def detect_language(self,audio):
        self.seen.append(int(audio[0]))
        code="en" if len(self.seen)==1 else "kn"
        return code,.95,[(code,.95),("hi",.05)]

engine=Engine()
audio=np.arange(60*16000)
result=detect(engine,audio,[{"start":0,"end":len(audio)}],lambda _:None)
assert result["language"]=="kn" and result["uncertain"] and len(set(engine.seen))==3
parts=[dict(start=i*2,end=i*2+2,text="The card is the card.") for i in range(6)]
parts.append(dict(start=12,end=16,text="Now pass the needle through the cloth."))
ranges=retry_ranges(parts,lambda _:False)
assert len(ranges)==2 and ranges[0][1]["end"]==12 and not ranges[1][0]
for p in parts[:6]:
    p["text"]="ಕಸೂತಿ ಕೆಲಸ"
assert repeated_segments(parts)==set(range(6))
print("Multiple samples, conflicting languages and English/Kannada repetition checks passed.")
