#!/usr/bin/env python3
import json, os, re, urllib.request
from pathlib import Path

URL = "https://integrate.api.nvidia.com/v1/chat/completions"
MODEL = os.environ.get("NVIDIA_MODEL", "z-ai/glm-5.3-flash")

POLICIES = {
    "ishowspeed": {
        "label": "IShowSpeed racing a robot in China",
        "path": Path("staged/ishowspeed/transcript.json"),
        "min_duration": 0.1,
        "max_duration": 120.0,
        "exact_count": None,
        "policy": "Return as many genuinely strong, distinct moments as the transcript supports. There is NO fixed clip count and NO minimum 30-second duration. Every clip must be at most 120 seconds. Do not pad the list with weak or repetitive moments. Prioritize self-contained moments with a clear setup and payoff; because this is a high-action video, use transcript evidence only and do not claim to detect visuals that are absent from the transcript."
    },
    "podcast": {
        "label": "Entrepreneur podcast",
        "path": Path("staged/entrepreneur-podcast/transcript.json"),
        "min_duration": 30.0,
        "max_duration": 59.0,
        "exact_count": 2,
        "policy": "Return exactly TWO strongest standalone clips. Each must be 30 to 59 seconds. Choose compelling spoken moments with a clear hook, enough context, meaningful development and payoff."
    },
}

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

def analyze(key, policy):
    label, path = policy["label"], policy["path"]
    words = words_from(path)
    transcript = "\\n".join("{:.3f}|{:.3f}|{}".format(w["start"], w["end"], w["text"]) for w in words)
    system = """You are an expert short-form video editor. Select strong, standalone moments from the supplied timestamped transcript. For every clip, start and end on complete spoken sentences or thoughts; never cut a sentence or payoff. Use only supplied word timestamps and do not invent words or times. Prefer distinct, non-overlapping moments. Follow the video-specific selection policy exactly. Return ONLY valid JSON in this shape: {"clips":[{"rank":1,"start":0.0,"end":0.0,"hook":"...","summary":"...","why_strong":"...","opening":"complete","ending":"complete"}]}. The clips array may contain a variable number of clips when the policy says there is no fixed count."""
    user = ("VIDEO: " + label + "\\nSELECTION POLICY: " + policy["policy"] +
            "\\nTRANSCRIPT (START|END|WORD):\\n" + transcript)
    payload = {"model": MODEL, "messages": [{"role":"system","content":system},{"role":"user","content":user}],
               "temperature":0.15, "max_tokens":8192, "reasoning_effort":"low",
               "response_format":{"type":"json_object"}}
    req = urllib.request.Request(URL, data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={"Authorization":"Bearer " + key,"Content-Type":"application/json"})
    with urllib.request.urlopen(req, timeout=240) as response:
        data = json.loads(response.read().decode("utf-8"))
    choice = (data.get("choices") or [None])[0]
    if not choice or choice.get("finish_reason") != "stop":
        raise ValueError(label + ": GLM response missing or incomplete")
    raw = re.sub(r"^\\s*```(?:json)?\\s*|\\s*```\\s*$", "", choice["message"]["content"].strip(), flags=re.I)
    clips = json.loads(raw).get("clips")
    if not isinstance(clips, list) or not clips:
        raise ValueError(label + ": GLM returned no clips")
    exact = policy["exact_count"]
    if exact is not None and len(clips) != exact:
        raise ValueError(label + ": expected exactly " + str(exact) + " clips, received " + str(len(clips)))
    for i, c in enumerate(clips, 1):
        s, e = float(c["start"]), float(c["end"])
        if e <= s:
            raise ValueError(label + " clip " + str(i) + ": invalid timestamp order")
        if not policy["min_duration"] <= e-s <= policy["max_duration"]:
            raise ValueError(label + " clip " + str(i) + ": duration outside " +
                str(policy["min_duration"]) + "-" + str(policy["max_duration"]) + " seconds")
        if c.get("opening") != "complete" or c.get("ending") != "complete":
            raise ValueError(label + " clip " + str(i) + ": incomplete boundary")
        ws = min(words, key=lambda w: abs(w["start"]-s))
        we = min(words, key=lambda w: abs(w["end"]-e))
        if abs(ws["start"]-s) > 0.35 or abs(we["end"]-e) > 0.35:
            raise ValueError(label + " clip " + str(i) + ": timestamps do not match transcript words")
        c["start"], c["end"] = ws["start"], we["end"]
        c["duration"] = round(c["end"]-c["start"], 3)
        if not policy["min_duration"] <= c["duration"] <= policy["max_duration"]:
            raise ValueError(label + " clip " + str(i) + ": word-aligned duration outside allowed range")
        c["transcript_excerpt"] = " ".join(w["text"] for w in words if w["start"] >= c["start"] and w["end"] <= c["end"])
    clips.sort(key=lambda c: c["start"])
    for previous, current in zip(clips, clips[1:]):
        if current["start"] < previous["end"]:
            raise ValueError(label + ": clips overlap")
    print("[GLM] " + label + ": validated " + str(len(clips)) + " clips", flush=True)
    return {"video":label,"model":MODEL,"clip_count":len(clips),"duration_policy_seconds":
            {"min":policy["min_duration"],"max":policy["max_duration"]},
            "clips":clips,"usage":data.get("usage",{})}

def main():
    key = os.environ.get("NVIDIA_API_KEY", "")
    if not key:
        raise SystemExit("Missing NVIDIA_API_KEY GitHub secret")
    results = [analyze(key, policy) for policy in POLICIES.values()]
    out = Path("analysis/glm-clip-selections.json")
    out.parent.mkdir(parents=True,exist_ok=True)
    out.write_text(json.dumps({"provider":"NVIDIA NIM","model":MODEL,"videos":results},indent=2,ensure_ascii=False),encoding="utf-8")
    print("[GLM] Saved " + str(out), flush=True)

if __name__ == "__main__":
    main()
