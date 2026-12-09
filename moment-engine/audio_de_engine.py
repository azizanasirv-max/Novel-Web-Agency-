#!/usr/bin/env python3
"""AUDIO DE: NVIDIA audio-first editorial discovery and OpenShorts handoff."""
import argparse, base64, json, os, re, sys, urllib.error, urllib.request
from pathlib import Path

MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
WORD = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*")

def tokens(text):
    return [x.lower().replace("’", "'") for x in WORD.findall(text or "")]

def valid_words(data):
    out = []
    for group in (data.get("words", []), data.get("segments", [])):
        for x in group:
            try:
                s, e, t = float(x["start"]), float(x["end"]), str(x.get("text", "")).strip()
            except (KeyError, TypeError, ValueError):
                continue
            if s >= 0 and e > s and t:
                out.append({"start": s, "end": e, "text": t})
        if out:
            break
    out.sort(key=lambda x: (x["start"], x["end"]))
    if not out:
        raise ValueError("No timestamped transcript words or segments")
    return out

def find_quote(words, quote, near_seconds=None):
    """Find an exact contiguous quote; disambiguate repeats near the model's estimate."""
    target = tokens(quote)
    flat, owner = [], []
    for i, w in enumerate(words):
        for t in tokens(w["text"]):
            flat.append(t)
            owner.append(i)
    if not target:
        return None
    matches = []
    for p in range(len(flat) - len(target) + 1):
        if flat[p:p+len(target)] == target:
            first, last = owner[p], owner[p+len(target)-1]
            matches.append((first, last))
    if not matches:
        return None
    if near_seconds is not None:
        try:
            anchor = float(near_seconds)
            return min(matches, key=lambda pair: abs(words[pair[0]]["start"] - anchor))
        except (TypeError, ValueError):
            pass
    return matches[0]

def parse_json(text):
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^\`\`\`(?:json)?\s*|\s*\`\`\`$", "", raw, flags=re.I)
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", raw, flags=re.S)
        if not m:
            raise ValueError("Model response contained no JSON object")
        obj = json.loads(m.group(0))
    if not isinstance(obj, dict) or not isinstance(obj.get("moments"), list):
        raise ValueError("Model JSON must contain a moments array")
    return obj

def make_prompt(words, duration, top_k):
    transcript = "\n".join(f'{w["start"]:.2f}-{w["end"]:.2f} {w["text"]}' for w in words)
    return f"""Listen to the ATTACHED AUDIO itself, not only the transcript. Act as an expert
short-form editorial director. Analyze the full {duration:.2f}-second recording and find up to
{top_k+5} distinct, compelling, self-contained moments, ranked strongest first. You decide
editorial quality and ranking. Prefer surprising insight, strong opinion, useful explanation,
emotion, story/payoff, humor, debate, or memorable statements. Judge meaning and spoken delivery.
Exclude housekeeping, repetition, dead air, and moments requiring missing context. Target 15-90s.
Never start mid-sentence or cut off a speaker's sentence, clause, example, or payoff. Include the
complete opening thought and complete ending thought, with natural lead-in context if needed.
For each candidate return rank, title, proposed_start_seconds, proposed_end_seconds,
opening_quote (exact contiguous first 5-15 transcript words), ending_quote (exact contiguous
final 5-15 words), editorial_score (0-100), hook_strength, standalone_context,
narrative_completeness, engagement_potential (each 0-10), opening_status and ending_status
("complete" or "incomplete"), and a concise reason. Quotes must be verbatim. Do not invent quotes
or timestamps. The gateway will align quoted anchors to Whisper word timestamps. No chain-of-thought.
Return only JSON: {{"moments":[{{"rank":1,"title":"...","proposed_start_seconds":1.0,
"proposed_end_seconds":35.0,"opening_quote":"...","ending_quote":"...","editorial_score":90,
"hook_strength":9,"standalone_context":9,"narrative_completeness":10,"engagement_potential":9,
"opening_status":"complete","ending_status":"complete","reason":"..."}}]}}
TIMESTAMPED TRANSCRIPT:
{transcript}"""

def call_nvidia(audio_path, transcript, key, top_k=5, timeout=1800):
    if not key:
        raise ValueError("NVIDIA_API_KEY is missing")
    words = valid_words(transcript)
    duration = float(transcript.get("duration_seconds") or words[-1]["end"])
    if duration <= 0:
        raise ValueError(f"Audio duration must be positive; got {duration:.2f}")
    mime = {".mp3":"audio/mpeg", ".wav":"audio/wav", ".flac":"audio/flac"}.get(audio_path.suffix.lower())
    if not mime:
        raise ValueError("Audio must be MP3, WAV, or FLAC")
    audio = base64.b64encode(audio_path.read_bytes()).decode("ascii")
    payload = {"model":MODEL,"messages":[{"role":"user","content":[
        {"type":"text","text":make_prompt(words,duration,top_k)},
        {"type":"audio_url","audio_url":{"url":f"data:{mime};base64,{audio}"}}
    ]}],"max_tokens":20480,"reasoning_budget":16384,"chat_template_kwargs":{"enable_thinking":True,"reasoning_budget":16384},"temperature":0.6,"top_p":0.95,"stream":False}
    req = urllib.request.Request(ENDPOINT,data=json.dumps(payload).encode(),
        headers={"Authorization":f"Bearer {key}","Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(req,timeout=timeout) as response:
            result=json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        raise RuntimeError(f"NVIDIA NIM HTTP {exc.code}: {exc.read().decode(errors='replace')[:1200]}") from exc
    except (urllib.error.URLError,TimeoutError) as exc:
        raise RuntimeError(f"NVIDIA NIM request failed: {exc}") from exc
    try:
        content=result["choices"][0]["message"]["content"]
    except (KeyError,IndexError,TypeError) as exc:
        raise RuntimeError("NVIDIA response missing message content") from exc
    obj=parse_json(content)
    obj["model"]=result.get("model",MODEL)
    obj["usage"]=result.get("usage",{})
    return obj

def build_handoff(model, transcript, source_video, top_k=5):
    words=valid_words(transcript)
    source_duration=float(transcript.get("duration_seconds") or words[-1]["end"])
    accepted=[]; rejected=[]; seen=set()
    for index,m in enumerate(model.get("moments",[])):
        if not isinstance(m,dict):
            rejected.append({"index":index,"reason":"not_object"}); continue
        a=find_quote(words,str(m.get("opening_quote","")),m.get("proposed_start_seconds"))
        b=find_quote(words,str(m.get("ending_quote","")),m.get("proposed_end_seconds"))
        if a is None or b is None:
            rejected.append({"rank":m.get("rank"),"reason":"quote_anchor_not_found"}); continue
        start,end=words[a[0]]["start"],words[b[1]]["end"]
        duration=end-start
        if end<=start: reason="invalid_anchor_order"
        elif start<0 or end>source_duration+0.05: reason="outside_source_bounds"
        elif duration<8 or duration>90: reason="duration_out_of_range"
        elif str(m.get("opening_status","")).lower()!="complete": reason="incomplete_opening"
        elif str(m.get("ending_status","")).lower()!="complete": reason="incomplete_ending"
        else: reason=""
        try: score=float(m.get("editorial_score"))
        except (TypeError,ValueError): score=-1
        if not reason and not 0<=score<=100: reason="invalid_editorial_score"
        key=(round(start,2),round(end,2))
        if not reason and key in seen: reason="duplicate_window"
        if reason:
            rejected.append({"rank":m.get("rank"),"reason":reason}); continue
        seen.add(key)
        text=" ".join(w["text"] for w in words if w["end"]>=start and w["start"]<=end)
        accepted.append({"start":start,"end":end,"duration":duration,"text":text,"score":score,
            "rank":m.get("rank",index+1),"title":str(m.get("title","")).strip(),
            "reason":str(m.get("reason","")).strip(),"opening_quote":m["opening_quote"],
            "ending_quote":m["ending_quote"],"subscores":{k:m.get(k) for k in
            ("hook_strength","standalone_context","narrative_completeness","engagement_potential")}})
    accepted.sort(key=lambda x:(x["score"],-int(x["rank"])),reverse=True)
    selected=[]
    for item in accepted:
        overlap=False
        for chosen in selected:
            inter=max(0,min(item["end"],chosen["end"])-max(item["start"],chosen["start"]))
            if inter/max(.001,min(item["duration"],chosen["duration"]))>0.5:
                overlap=True; break
        if not overlap: selected.append(item)
        if len(selected)>=top_k: break
    clips=[]
    for rank,item in enumerate(selected,1):
        clips.append({"clip_id":f"clip_{rank:02d}","rank":rank,"source_video":source_video,
            "source_start_seconds":round(item["start"],3),"source_end_seconds":round(item["end"],3),
            "duration_seconds":round(item["duration"],3),"transcript":item["text"],
            "final_score":round(item["score"]/100,4),"audio_de_editorial_score":item["score"],
            "audio_de_model_rank":item["rank"],"title":item["title"],"editorial_reason":item["reason"],
            "opening_quote":item["opening_quote"],"ending_quote":item["ending_quote"],
            "nvidia_subscores":item["subscores"],
            "render":{"engine":"OpenShorts Reframe V2","aspect_ratio":"9:16","input_is_source_segment":True}})
    return {"schema_version":"1.0","component":"AUDIO DE Engine",
        "status":"ready" if clips else "no_eligible_clips","source_video":source_video,
        "source_duration_seconds":source_duration,"selection_limit":top_k,"selected_count":len(clips),
        "clips":clips,"model":model.get("model",MODEL),"provider":"NVIDIA NIM",
        "editorial_authority":"audio multimodal reasoning model",
        "deterministic_responsibilities":["quote-to-word timestamp alignment","source/duration validation",
            "duplicate and overlap removal","OpenShorts handoff serialization"],
        "rejected_candidate_count":len(rejected),"rejected_candidates":rejected}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--audio",type=Path,required=True); p.add_argument("--transcript",type=Path,required=True)
    p.add_argument("--source-video",default="downloads/source-video.mp4"); p.add_argument("--top-k",type=int,default=5)
    p.add_argument("--output",type=Path,default=Path("audio-de-results.json"))
    p.add_argument("--handoff",type=Path,default=Path("openshorts-handoff.json")); a=p.parse_args()
    if not a.audio.is_file() or not a.transcript.is_file(): p.error("Audio and transcript must exist")
    transcript=json.loads(a.transcript.read_text(encoding="utf-8"))
    model=call_nvidia(a.audio,transcript,os.environ.get("NVIDIA_API_KEY",""),a.top_k)
    handoff=build_handoff(model,transcript,a.source_video,a.top_k)
    a.output.write_text(json.dumps(model,indent=2,ensure_ascii=False),encoding="utf-8")
    a.handoff.write_text(json.dumps(handoff,indent=2,ensure_ascii=False),encoding="utf-8")
    print("Model:",model.get("model",MODEL),"returned:",len(model.get("moments",[])),
          "valid clips:",handoff["selected_count"],"/",a.top_k)
    for c in handoff["clips"]:
        print(f'#{c["rank"]} {c["source_start_seconds"]:.2f}-{c["source_end_seconds"]:.2f}s score={c["audio_de_editorial_score"]}')
    if handoff["selected_count"]!=a.top_k:
        print("Insufficient validated clips; no filler generated.",file=sys.stderr); return 2
    return 0
if __name__=="__main__":
    raise SystemExit(main())
