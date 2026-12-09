#!/usr/bin/env python3
"""AUDIO DE: single-request long-context Whisper transcript discovery."""
import argparse, base64, json, os, re, subprocess, sys, urllib.error, urllib.request
from pathlib import Path

MODEL = "nvidia/nemotron-3-ultra-550b-a55b"
ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
WORD = re.compile(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*")
DEFAULT_CHUNK_SECONDS = 480
DEFAULT_OVERLAP_SECONDS = 30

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

def plan_chunks(duration, chunk_seconds=DEFAULT_CHUNK_SECONDS, overlap_seconds=DEFAULT_OVERLAP_SECONDS):
    duration, chunk_seconds, overlap_seconds = float(duration), float(chunk_seconds), float(overlap_seconds)
    if duration <= 0 or chunk_seconds <= 0 or overlap_seconds < 0 or overlap_seconds >= chunk_seconds:
        raise ValueError("Invalid duration/chunk/overlap configuration")
    step = chunk_seconds - overlap_seconds
    chunks, start, index = [], 0.0, 1
    while start < duration:
        end = min(duration, start + chunk_seconds)
        chunks.append({"index": index, "start": round(start, 3), "end": round(end, 3),
                       "duration": round(end - start, 3)})
        if end >= duration:
            break
        start += step
        index += 1
    return chunks

def localize_transcript(words, start, end):
    local = []
    for w in words:
        if w["end"] > start and w["start"] < end:
            local.append({"start": round(max(0.0, w["start"] - start), 3),
                          "end": round(min(end, w["end"]) - start, 3), "text": w["text"]})
    if not local:
        raise ValueError(f"No transcript words in audio chunk {start:.2f}-{end:.2f}s")
    return local

def offset_moments(moments, offset, chunk_index):
    shifted = []
    for moment in moments:
        if not isinstance(moment, dict):
            shifted.append(moment)
            continue
        item = dict(moment)
        for key in ("proposed_start_seconds", "proposed_end_seconds"):
            if item.get(key) is not None:
                item[key] = round(float(item[key]) + offset, 3)
        item["source_chunk_index"] = chunk_index
        shifted.append(item)
    return shifted

def quote_matches(words, quote, near_seconds=None, radius_seconds=120.0):
    """Exact-first, then token-edit-distance matching near model-proposed global time."""
    target = tokens(quote)
    if not target: return []
    flat, owner = [], []
    for i, word in enumerate(words):
        for token in tokens(word["text"]):
            flat.append(token); owner.append(i)
    def sim(a, b):
        prev = list(range(len(b)+1))
        for i, x in enumerate(a, 1):
            cur = [i]
            for j, y in enumerate(b, 1):
                cur.append(min(cur[-1]+1, prev[j]+1, prev[j-1]+(x != y)))
            prev = cur
        return 1-prev[-1]/max(1,len(a),len(b))
    n=len(target); exact=[]
    for p in range(len(flat)-n+1):
        if flat[p:p+n] == target:
            a,b=owner[p],owner[p+n-1]
            if near_seconds is None or abs(words[a]["start"]-float(near_seconds)) <= radius_seconds:
                exact.append((a,b,1.0))
    if exact: return exact
    if n < 4: return []
    found=[]; threshold=0.68 if n < 8 else 0.78
    for size in range(max(3,n-2),n+3):
        for p in range(len(flat)-size+1):
            a,b=owner[p],owner[p+size-1]
            if near_seconds is not None and abs(words[a]["start"]-float(near_seconds)) > radius_seconds: continue
            score=sim(target,flat[p:p+size])
            if score >= threshold: found.append((a,b,score))
    unique={}
    for a,b,s in found: unique[(a,b)]=max(s,unique.get((a,b),0))
    return [(a,b,s) for (a,b),s in unique.items()]

def find_quote(words, quote, near_seconds=None):
    matches=quote_matches(words,quote,near_seconds)
    if not matches: return None
    m=max(matches,key=lambda x:(x[2],-abs(words[x[0]]["start"]-float(near_seconds)) if near_seconds is not None else -x[0]))
    return m[0],m[1]

def response_text(content):
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        return "\n".join(parts)
    return ""

def parse_json(text):
    raw = (text or "").strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.I)
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError:
        m = re.search(r"\{.*\}", raw, flags=re.S)
        if not m:
            raise ValueError("Model response contained no JSON object")
        try:
            obj = json.loads(m.group(0))
        except json.JSONDecodeError as exc:
            raise ValueError("Model response contained malformed JSON") from exc
    if not isinstance(obj, dict) or not isinstance(obj.get("moments"), list):
        raise ValueError("Model JSON must contain a moments array")
    return obj

def make_prompt(words, duration, candidate_limit=30):
    transcript = "\n".join("{:.3f}-{:.3f} {}".format(w["start"],w["end"],w["text"]) for w in words)
    schema = json.dumps({"moments": [{
        "rank": 1, "title": "...", "proposed_start_seconds": 12.3,
        "proposed_end_seconds": 48.2, "opening_quote": "opening words",
        "ending_quote": "ending words", "editorial_score": 92,
        "hook_strength": 9, "standalone_context": 9, "narrative_completeness": 10,
        "engagement_potential": 9, "opening_status": "complete",
        "ending_status": "complete", "reason": "Short editorial justification."
    }]})
    return """You are an expert short-form video editor. Analyze the COMPLETE timestamped Whisper transcript
of a %.2f-second recording in one pass. Discover up to %d strong, distinct, self-contained clip
candidates across the ENTIRE conversation. Aim for 30 candidates when supported; do not stop at five.
Return fewer only when fewer genuinely strong moments exist. Prioritize surprising insights, strong
opinions, useful explanations, emotional moments, stories with payoff, humor, debate and hooks.
Rank globally and avoid duplicates or heavily overlapping moments.

For each candidate return rank, title, proposed_start_seconds, proposed_end_seconds, opening_quote,
ending_quote, editorial_score (0-100), hook_strength, standalone_context, narrative_completeness,
engagement_potential (each 0-10), opening_status, ending_status and a concise reason of at most 20 words.
Target 15-90 seconds. Include complete opening and ending thoughts; never cut sentences, clauses,
examples or payoffs. Quotes should reproduce the transcript as closely as possible. Whisper may contain
minor recognition errors or filler-word differences; do not discard a strong moment for a minor mismatch.
Use GLOBAL timestamps close to the quoted words. Do not invent speech or timestamps. Return compact valid
JSON only, no markdown or chain-of-thought.
Schema: %s
FULL GLOBAL TIMESTAMPED WHISPER TRANSCRIPT:
%s""" % (duration, candidate_limit, schema, transcript)

def call_nvidia(words, duration, key, candidate_limit=30, timeout=1800):
    if not key:
        raise ValueError("NVIDIA_API_KEY is missing")
    payload = {"model": MODEL, "messages": [{"role": "user",
        "content": make_prompt(words, duration, candidate_limit)}], "max_tokens": 32768,
        "reasoning_effort": "medium", "temperature": 0.2, "stream": False}
    req = urllib.request.Request(ENDPOINT, data=json.dumps(payload).encode(),
        headers={"Authorization": "Bearer " + key, "Content-Type": "application/json",
                 "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            result = json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        raise RuntimeError("NVIDIA NIM HTTP {}: {}".format(exc.code,
            exc.read().decode(errors="replace")[:1800])) from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise RuntimeError("NVIDIA NIM request failed: {}".format(exc)) from exc
    choices = result.get("choices") or []
    if not choices or not isinstance(choices[0], dict):
        raise ValueError("NVIDIA response contained no completion choice")
    choice = choices[0]
    content = response_text((choice.get("message") or {}).get("content"))
    finish = choice.get("finish_reason", "unknown")
    if not content.strip():
        raise ValueError("NVIDIA returned empty content; finish_reason={}".format(finish))
    obj = parse_json(content)
    obj["model"] = result.get("model", MODEL)
    obj["usage"] = result.get("usage", {})
    obj["finish_reason"] = finish
    return obj

def analyze_transcript(transcript, key, candidate_limit=30):
    words = valid_words(transcript)
    duration = float(transcript.get("duration_seconds") or words[-1]["end"])
    estimate = max(1, int(sum(len(w["text"]) for w in words) / 3.5))
    print("[AUDIO DE] One full-transcript request: {} timestamped entries; estimated transcript tokens={}; duration={:.1f}s.".format(len(words), estimate, duration), flush=True)
    result = call_nvidia(words, duration, key, candidate_limit)
    if not isinstance(result.get("moments"), list):
        raise ValueError("Nemotron response moments field is not a list")
    result["analysis_strategy"] = "single-request full-transcript long-context reasoning"
    result["transcript_word_count"] = len(words)
    result["estimated_transcript_tokens"] = estimate
    print("[AUDIO DE] Returned {} candidates; usage={}".format(len(result["moments"],), result.get("usage", {})), flush=True)
    return result

def build_handoff(model, transcript, source_video, top_k=5):
    words=valid_words(transcript); duration=float(transcript.get("duration_seconds") or words[-1]["end"])
    accepted=[]; rejected=[]; seen=set()
    for idx,m in enumerate(model.get("moments",[])):
        if not isinstance(m,dict):
            rejected.append({"index":idx,"reason":"not_object"}); continue
        try: ps,pe=float(m.get("proposed_start_seconds")),float(m.get("proposed_end_seconds"))
        except (TypeError,ValueError): ps=pe=None
        aa=quote_matches(words,str(m.get("opening_quote","")),ps)
        bb=quote_matches(words,str(m.get("ending_quote","")),pe)
        if not aa or not bb:
            rejected.append({"rank":m.get("rank"),"reason":"quote_anchor_not_found"}); continue
        pairs=[]
        for a in aa:
            for b in bb:
                start,end=words[a[0]]["start"],words[b[1]]["end"]; length=end-start
                if end<=start or length<8 or length>90: continue
                dist=(abs(start-ps) if ps is not None else 0)+(abs(end-pe) if pe is not None else 0)
                dist+=(2-a[2]-b[2])*20
                pairs.append((dist,start,end))
        if not pairs:
            rejected.append({"rank":m.get("rank"),"reason":"no_ordered_boundary_pair"}); continue
        _,start,end=min(pairs,key=lambda x:x[0])
        reason=""
        if start<0 or end>duration+0.05: reason="outside_source_bounds"
        elif str(m.get("opening_status","complete")).lower() not in ("complete","unknown",""): reason="incomplete_opening"
        elif str(m.get("ending_status","complete")).lower() not in ("complete","unknown",""): reason="incomplete_ending"
        try: score=float(m.get("editorial_score"))
        except (TypeError,ValueError): score=-1
        if not reason and not 0<=score<=100: reason="invalid_editorial_score"
        key=(round(start,2),round(end,2))
        if not reason and key in seen: reason="duplicate_window"
        if reason:
            rejected.append({"rank":m.get("rank"),"reason":reason}); continue
        seen.add(key)
        text=" ".join(w["text"] for w in words if w["end"]>=start and w["start"]<=end)
        accepted.append({"start":start,"end":end,"duration":end-start,"text":text,"score":score,
          "rank":m.get("rank",idx+1),"title":str(m.get("title","")).strip(),"reason":str(m.get("reason","")).strip(),
          "opening_quote":m.get("opening_quote",""),"ending_quote":m.get("ending_quote",""),
          "subscores":{k:m.get(k) for k in ("hook_strength","standalone_context","narrative_completeness","engagement_potential")}})
    accepted.sort(key=lambda x:(x["score"],-int(x["rank"])),reverse=True)
    selected=[]
    for item in accepted:
        if any(max(0,min(item["end"],c["end"])-max(item["start"],c["start"])) /
               max(.001,min(item["duration"],c["duration"])) > .5 for c in selected): continue
        selected.append(item)
        if len(selected)>=top_k: break
    clips=[]
    for rank,item in enumerate(selected,1):
        clips.append({"clip_id":"clip_{:02d}".format(rank),"rank":rank,"source_video":source_video,
          "source_start_seconds":round(item["start"],3),"source_end_seconds":round(item["end"],3),
          "duration_seconds":round(item["duration"],3),"transcript":item["text"],
          "final_score":round(item["score"]/100,4),"audio_de_editorial_score":item["score"],
          "audio_de_model_rank":item["rank"],"source_chunk_index":None,"title":item["title"],
          "editorial_reason":item["reason"],"opening_quote":item["opening_quote"],"ending_quote":item["ending_quote"],
          "nvidia_subscores":item["subscores"],"render":{"engine":"OpenShorts Reframe V2","aspect_ratio":"9:16","input_is_source_segment":True}})
    return {"schema_version":"1.1","component":"AUDIO DE Engine","status":"ready" if len(clips)==top_k else "insufficient_valid_clips",
      "source_video":source_video,"source_duration_seconds":duration,"selection_limit":top_k,"selected_count":len(clips),
      "clips":clips,"model":model.get("model",MODEL),"provider":"NVIDIA NIM",
      "analysis_strategy":model.get("analysis_strategy","single-request full-transcript long-context reasoning"),
      "transcript_word_count":model.get("transcript_word_count"),"estimated_transcript_tokens":model.get("estimated_transcript_tokens"),
      "model_usage":model.get("usage",{}),"chunk_count":model.get("chunk_count",1),"chunk_plan":model.get("chunk_plan",[]),
      "chunk_reports":model.get("chunk_reports",[]),"editorial_authority":"long-context transcript reasoning model",
      "deterministic_responsibilities":["flexible quote-to-word timestamp alignment","source/duration validation","duplicate and overlap removal","OpenShorts handoff serialization"],
      "discovered_candidate_count":len(model.get("moments",[])),"validated_candidate_count":len(accepted),
      "rejected_candidate_count":len(rejected),"rejected_candidates":rejected}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--transcript",type=Path,required=True)
    p.add_argument("--source-video",default="downloads/source-video.mp4")
    p.add_argument("--top-k",type=int,default=5,help="Final clip count (5-20)")
    p.add_argument("--candidate-limit",type=int,default=30,help="Candidate discovery limit (5-50)")
    p.add_argument("--output",type=Path,default=Path("audio-de-results.json"))
    p.add_argument("--handoff",type=Path,default=Path("openshorts-handoff.json"))
    a=p.parse_args()
    if not a.transcript.is_file(): p.error("Whisper transcript must exist")
    if not 5 <= a.top_k <= 20: p.error("--top-k must be between 5 and 20")
    if not 5 <= a.candidate_limit <= 50: p.error("--candidate-limit must be between 5 and 50")
    transcript=json.loads(a.transcript.read_text(encoding="utf-8"))
    model=analyze_transcript(transcript,os.environ.get("NVIDIA_API_KEY",""),a.candidate_limit)
    handoff=build_handoff(model,transcript,a.source_video,a.top_k)
    a.output.write_text(json.dumps(model,indent=2,ensure_ascii=False),encoding="utf-8")
    a.handoff.write_text(json.dumps(handoff,indent=2,ensure_ascii=False),encoding="utf-8")
    print("Model:",model.get("model",MODEL),"discovered:",len(model["moments"]),"validated:",handoff["validated_candidate_count"],"final clips:",handoff["selected_count"],"/",a.top_k)
    for c in handoff["clips"]:
        print("#{} {:.2f}-{:.2f}s score={}".format(c["rank"],c["source_start_seconds"],c["source_end_seconds"],c["audio_de_editorial_score"]))
    if handoff["selected_count"]!=a.top_k:
        print("Insufficient validated clips; no filler generated.",file=sys.stderr); return 2
    return 0
if __name__=="__main__":
    raise SystemExit(main())

# Trigger isolated full-transcript Nemotron 3 Ultra verification run.
