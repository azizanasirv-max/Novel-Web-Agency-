#!/usr/bin/env python3
"""Candidate-by-candidate NVIDIA Nemotron 3 Nano Omni boundary reasoning through OpenRouter.

The workflow supplies the repository secret as OPENROUTER_API_KEY.

Only sends a small timestamped transcript excerpt around each candidate. Requests
are strictly sequential. No audio/video is uploaded and no full-transcript prompt
is constructed.
"""
from __future__ import annotations
import argparse, json, os, re, time, urllib.error, urllib.request
from pathlib import Path
from typing import Any

API_URL = "https://openrouter.ai/api/v1/chat/completions"
MODEL = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
MAX_CONTEXT_TOKENS = 256000
MAX_COMPLETION_TOKENS = 65536
REQUEST_COMPLETION_CAP = 2000
SAFE_INPUT_ESTIMATE = 7000
EDGE_CONTEXT_SECONDS = 18.0

SYSTEM = """You are a precise spoken-language clip-boundary editor.
Your ONLY task is to decide whether a proposed clip starts or ends MID-SENTENCE
or with an actually incomplete grammatical thought that makes the speech hard
to understand. Do not penalize missing earlier context, missing setup, pronouns,
or an otherwise complete opening such as 'I remember...', 'He said...', 'And
that's when...' when it is understandable. Do not extend merely to add context.
Preserve good boundaries. Prefer KEEP. Adjust only to include the missing words
of the same sentence/thought. Do not expand across a topic change or into a new
unrelated sentence. Never invent transcript text. Choose timestamps only from
the supplied word timestamps. If uncertain, choose REVIEW and keep the original
timestamps. Return JSON only with keys:
decision ('keep'|'adjust'|'review'),
start (number), end (number),
opening ('complete'|'mid_sentence'|'fragment'|'uncertain'),
ending ('complete'|'mid_sentence'|'fragment'|'uncertain'),
reason (short string).
A complete opening may be conversational or pronoun-led. A sentence that starts
naturally at its beginning is acceptable even if earlier context is absent.
"""

def load_words(transcript: dict[str,Any]) -> list[dict[str,Any]]:
    raw=transcript.get("words") or []
    if not raw:
        for seg in transcript.get("segments",[]):
            raw.extend(seg.get("words",[]))
    out=[]
    for w in raw:
        try:
            s,e=float(w["start"]),float(w["end"]); t=str(w["text"]).strip()
        except (KeyError,TypeError,ValueError): continue
        if s>=0 and e>s and t: out.append({"start":s,"end":e,"text":t})
    out.sort(key=lambda x:(x["start"],x["end"]))
    return out

def estimate_tokens(text: str) -> int:
    # Conservative rough estimate; actual usage is recorded from OpenRouter response.
    return max(1,(len(text.encode("utf-8"))+2)//3)

def context_for(words:list[dict[str,Any]], start:float, end:float, margin:float=18.0):
    # Send only the two edge neighborhoods, never the entire candidate transcript.
    ranges=[(start-margin,start+margin),(end-margin,end+margin)]
    return [w for w in words if any(w["end"]>=lo and w["start"]<=hi for lo,hi in ranges)]

def build_prompt(candidate:dict[str,Any], words:list[dict[str,Any]], baseline:dict[str,Any], max_input:int):
    s,e=float(candidate["start"]),float(candidate["end"])
    selected=context_for(words,s,e)
    opening=[w for w in selected if w["end"]>=s-18 and w["start"]<=s+18]
    ending=[w for w in selected if w["end"]>=e-18 and w["start"]<=e+18]
    def render(ws):
        return "\\n".join(f'{w["start"]:.2f}\\t{w["end"]:.2f}\\t{w["text"]}' for w in ws)
    excerpt="OPENING EDGE\\n"+render(opening)+"\\n\\nENDING EDGE\\n"+render(ending)
    if estimate_tokens(excerpt)+900 > max_input:
        raise RuntimeError("Edge transcript excerpt exceeds safe input estimate; reduce edge context instead of sending a full transcript.")
    payload={
      "candidate_start":s,"candidate_end":e,
      "candidate_text_opening":" ".join(w["text"] for w in opening),
      "candidate_text_ending":" ".join(w["text"] for w in ending),
      "previous_refiner_window":{"start":baseline.get("start"),"end":baseline.get("end")},
      "previous_refiner_status":baseline.get("validation",{}).get("status"),
      "previous_refiner_reasons":baseline.get("validation",{}).get("reasons",[]),
      "transcript_excerpt_format":"start_seconds<TAB>end_seconds<TAB>word; opening and ending regions are separate",
      "transcript_excerpt":excerpt,
      "instructions":"Evaluate opening and ending independently. Do not demand missing prior context. A natural complete opening like 'I remember...' is fine. Identify only mid-sentence cuts or an unfinished thought that makes speech unintelligible. Suggest minimal boundary adjustments from supplied word timestamps; otherwise keep."
    }
    return payload,selected

class ProviderRateLimit(RuntimeError):
    def __init__(self, retry_after: str, detail: str):
        self.retry_after = retry_after
        super().__init__(f"OpenRouter rate limit (429); retry-after={retry_after}; {detail}")

def request_openrouter(api_key:str, user_payload:dict[str,Any], timeout:int=150):
    body={
      "model":MODEL,
      "messages":[
        {"role":"system","content":SYSTEM},
        {"role":"user","content":json.dumps(user_payload,ensure_ascii=False,separators=(",",":"))}
      ],
      "temperature":0.1,
      "max_tokens":REQUEST_COMPLETION_CAP,
      "reasoning":{"effort":"high"},
      "provider":{"allow_fallbacks":False},
      "response_format":{"type":"json_object"}
    }
    data=json.dumps(body).encode()
    req=urllib.request.Request(API_URL,data=data,headers={
      "Authorization":f"Bearer {api_key}",
      "Content-Type":"application/json",
      "Accept":"application/json",
      "HTTP-Referer":"https://github.com/azizanasirv-max/Novel-Web-Agency-",
      "X-Title":"Novel Web Agency Boundary Reasoning Test",
      "User-Agent":"NovelWebAgency-MomentEngine/1.0 (+https://github.com/azizanasirv-max/Novel-Web-Agency-)"
    })
    try:
        with urllib.request.urlopen(req,timeout=timeout) as response:
            raw=response.read().decode()
            result=json.loads(raw)
            headers=dict(response.headers.items())
    except urllib.error.HTTPError as exc:
        detail=exc.read().decode(errors="replace")[:1200]
        if exc.code==429:
            retry=exc.headers.get("retry-after","")
            raise ProviderRateLimit(retry, detail) from exc
        raise RuntimeError(f"OpenRouter API HTTP {exc.code}: {detail}") from exc
    content=result["choices"][0]["message"].get("content") or "{}"
    parsed=json.loads(content)
    usage=result.get("usage",{})
    return parsed,usage,headers

def nearest_word_boundary(value:float, words:list[dict[str,Any]], side:str, tolerance:float=0.30):
    vals=[w["start"] if side=="start" else w["end"] for w in words]
    if not vals: return None
    nearest=min(vals,key=lambda x:abs(x-value))
    return nearest if abs(nearest-value)<=tolerance else None

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--discovery",type=Path,required=True)
    p.add_argument("--transcript",type=Path,required=True)
    p.add_argument("--baseline",type=Path,required=True)
    p.add_argument("--output",type=Path,required=True)
    p.add_argument("--max-input-estimate",type=int,default=SAFE_INPUT_ESTIMATE)
    args=p.parse_args()
    key=os.environ.get("OPENROUTER_API_KEY")
    if not key: raise SystemExit("Missing GitHub Actions secret OPENROUTER_API_KEY.")
    discovery=json.loads(args.discovery.read_text())
    transcript=json.loads(args.transcript.read_text())
    baseline_data=json.loads(args.baseline.read_text())
    words=load_words(transcript)
    if not words: raise SystemExit("Transcript has no valid word timestamps.")
    baseline_by_key={}
    for item in baseline_data.get("refined_candidates",[]):
        c=item.get("candidate",{})
        try: baseline_by_key[(round(float(c["start"]),2),round(float(c["end"]),2))]=item
        except (KeyError,TypeError,ValueError): pass
    output={"schema_version":"1.0-openrouter-experimental","model":MODEL,
      "context_window_tokens":MAX_CONTEXT_TOKENS,"model_max_completion_tokens":MAX_COMPLETION_TOKENS,
      "per_request_completion_cap":REQUEST_COMPLETION_CAP,
      "processing":"one candidate per sequential API request; transcript excerpt only",
      "video_id":discovery.get("video_id"),"candidate_count":len(discovery.get("candidates",[])),
      "completed_count":0,"candidates":[],"token_usage":{"prompt_tokens":0,"completion_tokens":0,"total_tokens":0}}
    args.output.parent.mkdir(parents=True,exist_ok=True)
    for index,candidate in enumerate(discovery.get("candidates",[]),1):
        key_id=(round(float(candidate["start"]),2),round(float(candidate["end"]),2))
        baseline=baseline_by_key.get(key_id,{})
        payload,used_words=build_prompt(candidate,words,baseline,args.max_input_estimate)
        estimate=estimate_tokens(json.dumps(payload,ensure_ascii=False))
        if estimate>args.max_input_estimate:
            raise RuntimeError(f"Candidate {index} prompt still exceeds safe input estimate: {estimate}")
        print(f"[OpenRouter Nemotron 3 Nano Omni] Candidate {index}/{output['candidate_count']} input_estimate={estimate}; sending one request.",flush=True)
        # OpenRouter on-demand tier has a rolling TPM window. Respect Retry-After
        # instead of aborting the experiment when a request exceeds the window.
        for attempt in range(1,7):
            try:
                answer,usage,headers=request_openrouter(key,payload)
                break
            except ProviderRateLimit as exc:
                if attempt == 6:
                    raise RuntimeError(f"OpenRouter rate limit persisted after 5 waits: {exc}") from exc
                try:
                    wait_seconds=max(1.0,float(exc.retry_after))
                except (TypeError,ValueError):
                    wait_seconds=min(60.0,15.0 * attempt)
                wait_seconds += 2.0  # small cushion for the rolling TPM window
                print(f"[OpenRouter Nemotron 3 Nano Omni] Rate limited; waiting {wait_seconds:.0f}s before retry "
                      f"({attempt}/5). Candidate {index} will not be skipped.",flush=True)
                time.sleep(wait_seconds)
        try:
            decision=str(answer.get("decision","review")).lower()
            proposed_start=float(answer.get("start",candidate["start"]))
            proposed_end=float(answer.get("end",candidate["end"]))
        except (TypeError,ValueError):
            decision="review"; proposed_start=float(candidate["start"]); proposed_end=float(candidate["end"])
        original_start=float(candidate["start"]); original_end=float(candidate["end"])
        reasons=[]
        if decision not in {"keep","adjust","review"}: decision="review"; reasons.append("invalid_model_decision")
        if decision=="adjust":
            snapped_start=nearest_word_boundary(proposed_start,used_words,"start")
            snapped_end=nearest_word_boundary(proposed_end,used_words,"end")
            if snapped_start is None or snapped_end is None:
                decision="review"; reasons.append("model_boundary_not_near_word_timestamp")
            else:
                proposed_start,proposed_end=snapped_start,snapped_end
                if proposed_start<original_start-12.0 or proposed_end>original_end+12.0:
                    decision="review"; reasons.append("proposed_extension_exceeds_12_second_safety_limit")
                if proposed_end<=proposed_start or proposed_end-proposed_start>90.0:
                    decision="review"; reasons.append("proposed_duration_invalid_or_over_90_seconds")
        if decision!="adjust":
            proposed_start,proposed_end=original_start,original_end
        usage_prompt=int(usage.get("prompt_tokens",estimate))
        usage_completion=int(usage.get("completion_tokens",0))
        output["token_usage"]["prompt_tokens"]+=usage_prompt
        output["token_usage"]["completion_tokens"]+=usage_completion
        output["token_usage"]["total_tokens"]+=int(usage.get("total_tokens",usage_prompt+usage_completion))
        item={
          "rank":index,"candidate":candidate,
          "baseline":{"status":baseline.get("validation",{}).get("status"),
                      "reasons":baseline.get("validation",{}).get("reasons",[]),
                      "start":baseline.get("start"),"end":baseline.get("end")},
          "model_result":{"decision":decision,"start":round(proposed_start,3),"end":round(proposed_end,3),
                  "opening":answer.get("opening","uncertain"),"ending":answer.get("ending","uncertain"),
                  "reason":str(answer.get("reason",""))[:700],"validation_reasons":reasons,
                  "usage":{"prompt_tokens":usage_prompt,"completion_tokens":usage_completion,
                           "total_tokens":int(usage.get("total_tokens",usage_prompt+usage_completion))}},
        }
        output["candidates"].append(item)
        output["completed_count"]+=1
        args.output.write_text(json.dumps(output,indent=2,ensure_ascii=False))
        print(f"[OpenRouter Nemotron 3 Nano Omni] Candidate {index}: {decision}; opening={item['model_result']['opening']}; ending={item['model_result']['ending']}; tokens={usage_prompt}+{usage_completion}",flush=True)
        # Strictly sequential: the next request is not sent until this response is processed.
    print(json.dumps({"completed":output["completed_count"],"candidate_count":output["candidate_count"],"token_usage":output["token_usage"]},indent=2))
if __name__=="__main__": main()
