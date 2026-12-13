#!/usr/bin/env python3
import json, os, re, urllib.request
from pathlib import Path

URL = "https://integrate.api.nvidia.com/v1/chat/completions"
MODEL = os.environ.get("NVIDIA_MODEL", "z-ai/glm-5.3-flash")
SYSTEM = """You are an expert short-form video editor. Read the complete timestamped transcript and select exactly TWO strongest standalone clips. Each must be 30 to 50 seconds. Choose compelling moments with a clear hook, enough context, a meaningful development and payoff. Avoid repetitive or context-dependent moments. Start and end on complete spoken sentences or thoughts; never cut a sentence or payoff. Use only supplied word timestamps and do not invent words or times. Prefer non-overlapping moments. Return only JSON with this shape: {"clips":[{"rank":1,"start":0.0,"end":0.0,"hook":"...","summary":"...","why_strong":"...","opening":"complete","ending":"complete"},{"rank":2,"start":0.0,"end":0.0,"hook":"...","summary":"...","why_strong":"...","opening":"complete","ending":"complete"}]}."""

def words_from(path):
    obj = json.loads(path.read_text(encoding="utf-8"))
    raw = obj.get("words") or []
    if not raw:
        for seg in obj.get("segments", []):
            raw.extend(seg.get("words") or [])
    words = []
    for w in raw:
        try:
            s, e, t = float(w["start"]), float(w["end"]), str(w["text"]).strip()
            if s >= 0 and e > s and t:
                words.append({"start": round(s, 3), "end": round(e, 3), "text": t})
        except (KeyError, TypeError, ValueError):
            pass
    words.sort(key=lambda x: x["start"])
    if not words:
        raise ValueError(str(path) + ": no word-level timestamps")
    return words

def analyze(label, path, key):
    words = words_from(path)
    transcript = "\n".join("{:.3f}|{:.3f}|{}".format(w["start"], w["end"], w["text"]) for w in words)
    payload = {"model": MODEL, "messages": [{"role":"system","content":SYSTEM},
        {"role":"user","content":"VIDEO: " + label + "\nFull transcript as START|END|WORD:\n" + transcript}],
        "temperature":0.15,"max_tokens":8192,"reasoning_effort":"low","response_format":{"type":"json_object"}}
    req = urllib.request.Request(URL, data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={"Authorization":"Bearer " + key,"Content-Type":"application/json"})
    with urllib.request.urlopen(req, timeout=240) as response:
        data = json.loads(response.read().decode("utf-8"))
    choice = (data.get("choices") or [None])[0]
    if not choice or choice.get("finish_reason") != "stop":
        raise ValueError(label + ": GLM response missing or incomplete")
    raw = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", choice["message"]["content"].strip(), flags=re.I)
    clips = json.loads(raw).get("clips")
    if not isinstance(clips, list) or len(clips) != 2:
        raise ValueError(label + ": expected exactly two clips")
    for i, c in enumerate(clips, 1):
        s, e = float(c["start"]), float(c["end"])
        if not 30 <= e-s <= 50:
            raise ValueError(label + " clip " + str(i) + ": duration outside 30-50 seconds")
        if c.get("opening") != "complete" or c.get("ending") != "complete":
            raise ValueError(label + " clip " + str(i) + ": incomplete boundary")
        ws = min(words, key=lambda w: abs(w["start"]-s))
        we = min(words, key=lambda w: abs(w["end"]-e))
        if abs(ws["start"]-s) > 0.35 or abs(we["end"]-e) > 0.35:
            raise ValueError(label + " clip " + str(i) + ": timestamps do not match transcript words")
        c["start"], c["end"] = ws["start"], we["end"]
        c["duration"] = round(c["end"]-c["start"], 3)
        c["transcript_excerpt"] = " ".join(w["text"] for w in words if w["start"] >= c["start"] and w["end"] <= c["end"])
    if clips[0]["start"] < clips[1]["end"] and clips[1]["start"] < clips[0]["end"]:
        raise ValueError(label + ": clips overlap")
    print("[GLM] " + label + ": validated two clips", flush=True)
    return {"video":label,"model":MODEL,"clips":clips,"usage":data.get("usage",{})}

def main():
    key = os.environ.get("NVIDIA_API_KEY", "")
    if not key:
        raise SystemExit("Missing NVIDIA_API_KEY GitHub secret")
    inputs = [("IShowSpeed racing a robot in China",Path("staged/ishowspeed/transcript.json")),
              ("Entrepreneur podcast",Path("staged/entrepreneur-podcast/transcript.json"))]
    results = [analyze(label,path,key) for label,path in inputs]
    out = Path("analysis/glm-clip-selections.json")
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps({"provider":"NVIDIA NIM","model":MODEL,"videos":results},indent=2,ensure_ascii=False),encoding="utf-8")
    print("[GLM] Saved " + str(out), flush=True)

if __name__ == "__main__":
    main()
