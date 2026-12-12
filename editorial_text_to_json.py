#!/usr/bin/env python3
"""Convert fixed-label Nemotron editorial text into validated JSON (stdlib only)."""
import argparse
import json
import re
import sys
from pathlib import Path

TOP_FIELDS = {"EDITORIAL_REVIEW_VERSION", "SOURCE_KEY", "SOURCE_VIDEO_ID", "SOURCE_TITLE",
              "TRANSCRIPT_REVIEWED", "TIMESTAMPED_WORD_COUNT", "CLIP_COUNT",
              "REJECTED_ALTERNATIVE_COUNT"}
CLIP_FIELDS = {"RANK", "CLIP_ID", "TITLE", "START_SECONDS", "END_SECONDS",
               "OPENING_QUOTE", "ENDING_QUOTE", "EDITORIAL_REASON",
               "HOOK_STRENGTH", "NARRATIVE_COMPLETENESS", "UNCERTAINTY_NOTES"}
KEY_RE = re.compile(r"^([A-Z][A-Z0-9_]*)\s*:\s*(.*)$")
EVIDENCE_RE = re.compile(r"^EVIDENCE_(\d+)_(TIME|QUOTE)$")
LIMITATION_RE = re.compile(r"^LIMITATION_(\d+)$")


class ParseError(ValueError):
    pass


def number(value, label):
    try:
        result = float(value)
    except (TypeError, ValueError) as exc:
        raise ParseError(f"{label} must be numeric: {value!r}") from exc
    if not (float("-inf") < result < float("inf")):
        raise ParseError(f"{label} must be finite")
    return result


def parse_editorial_text(text):
    if not isinstance(text, str) or not text.strip():
        raise ParseError("Input is empty")
    top, clips_raw, limitations = {}, [], {}
    current, in_clip = None, False

    for line_no, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line:
            continue
        if line == "CLIP_BEGIN":
            if in_clip:
                raise ParseError(f"Line {line_no}: nested CLIP_BEGIN")
            current, in_clip = {}, True
            continue
        if line == "CLIP_END":
            if not in_clip:
                raise ParseError(f"Line {line_no}: CLIP_END without CLIP_BEGIN")
            clips_raw.append(current)
            current, in_clip = None, False
            continue
        match = KEY_RE.match(line)
        if not match:
            raise ParseError(f"Line {line_no}: expected LABEL: value")
        key, value = match.groups()
        if in_clip:
            if key in current:
                raise ParseError(f"Line {line_no}: duplicate clip field {key}")
            current[key] = value
        elif key.startswith("LIMITATION_"):
            lm = LIMITATION_RE.match(key)
            if not lm:
                raise ParseError(f"Line {line_no}: invalid limitation label {key}")
            index = int(lm.group(1))
            if index in limitations:
                raise ParseError(f"Line {line_no}: duplicate {key}")
            limitations[index] = value
        else:
            if key in top:
                raise ParseError(f"Line {line_no}: duplicate top-level field {key}")
            top[key] = value

    if in_clip:
        raise ParseError("Missing CLIP_END")
    missing = sorted(TOP_FIELDS - top.keys())
    if missing:
        raise ParseError("Missing top-level fields: " + ", ".join(missing))
    unknown = sorted(top.keys() - TOP_FIELDS)
    if unknown:
        raise ParseError("Unknown top-level fields: " + ", ".join(unknown))
    if top["EDITORIAL_REVIEW_VERSION"] != "1":
        raise ParseError("Unsupported editorial text version")
    if top["TRANSCRIPT_REVIEWED"] != "YES":
        raise ParseError("TRANSCRIPT_REVIEWED must be YES")
    if not all(top[k].strip() for k in ("SOURCE_KEY", "SOURCE_VIDEO_ID", "SOURCE_TITLE")):
        raise ParseError("Source identifiers and title cannot be empty")

    try:
        word_count = int(top["TIMESTAMPED_WORD_COUNT"])
        clip_count = int(top["CLIP_COUNT"])
        rejected_count = int(top["REJECTED_ALTERNATIVE_COUNT"])
    except ValueError as exc:
        raise ParseError("Word, clip, and rejected-alternative counts must be integers") from exc
    if word_count <= 0 or clip_count != 2 or rejected_count != 0:
        raise ParseError("Require positive word count, exactly 2 clips, and 0 rejected alternatives")
    if len(clips_raw) != clip_count:
        raise ParseError(f"CLIP_COUNT says {clip_count}, found {len(clips_raw)}")

    clips = []
    for idx, raw in enumerate(clips_raw, 1):
        missing = sorted(CLIP_FIELDS - raw.keys())
        if missing:
            raise ParseError(f"Clip {idx} missing fields: " + ", ".join(missing))
        evidence = {}
        for key, value in raw.items():
            em = EVIDENCE_RE.match(key)
            if em:
                n, kind = int(em.group(1)), em.group(2)
                evidence.setdefault(n, {})[kind] = value
            elif key not in CLIP_FIELDS:
                raise ParseError(f"Clip {idx}: unknown field {key}")
        if not evidence:
            raise ParseError(f"Clip {idx} needs timestamped evidence")
        evidence_out = []
        for n in sorted(evidence):
            item = evidence[n]
            if set(item) != {"TIME", "QUOTE"} or not item["QUOTE"].strip():
                raise ParseError(f"Clip {idx}: evidence {n} requires TIME and QUOTE")
            evidence_out.append({"timestamp_seconds": round(number(item["TIME"], "Evidence time"), 3),
                                 "quote": item["QUOTE"]})

        try:
            rank = int(raw["RANK"])
            hook = int(raw["HOOK_STRENGTH"])
            completeness = int(raw["NARRATIVE_COMPLETENESS"])
        except ValueError as exc:
            raise ParseError(f"Clip {idx}: rank and scores must be integers") from exc
        if rank != idx:
            raise ParseError(f"Clip {idx}: expected rank {idx}")
        if not re.fullmatch(r"[a-z0-9]+(?:_[a-z0-9]+)*", raw["CLIP_ID"]):
            raise ParseError(f"Clip {idx}: CLIP_ID must be lowercase snake_case")
        start, end = number(raw["START_SECONDS"], "START_SECONDS"), number(raw["END_SECONDS"], "END_SECONDS")
        duration = end - start
        if start < 0 or not 30 <= duration <= 50:
            raise ParseError(f"Clip {idx}: duration must be 30–50 seconds and start nonnegative")
        if not 1 <= hook <= 10 or not 1 <= completeness <= 10:
            raise ParseError(f"Clip {idx}: scores must be integers from 1 to 10")
        for field in ("TITLE", "OPENING_QUOTE", "ENDING_QUOTE", "EDITORIAL_REASON"):
            if not raw[field].strip():
                raise ParseError(f"Clip {idx}: {field} cannot be empty")
        if any(not start <= item["timestamp_seconds"] <= end for item in evidence_out):
            raise ParseError(f"Clip {idx}: evidence timestamp falls outside clip")
        clips.append({
            "rank": rank, "clip_id": raw["CLIP_ID"], "title": raw["TITLE"],
            "source_start_seconds": round(start, 3), "source_end_seconds": round(end, 3),
            "duration_seconds": round(duration, 2), "opening_quote": raw["OPENING_QUOTE"],
            "ending_quote": raw["ENDING_QUOTE"], "editorial_reason": raw["EDITORIAL_REASON"],
            "hook_strength": hook, "narrative_completeness": completeness,
            "transcript_evidence": evidence_out, "uncertainty_notes": raw["UNCERTAINTY_NOTES"]
        })

    if clips[0]["source_end_seconds"] > clips[1]["source_start_seconds"]:
        raise ParseError("Clips overlap or are not in chronological order")
    if not limitations or sorted(limitations) != list(range(1, len(limitations) + 1)):
        raise ParseError("LIMITATION labels must be consecutive starting at 1")
    return {
        "schema_version": "1.0", "model": "Nemotron",
        "source_key": top["SOURCE_KEY"], "source_video_id": top["SOURCE_VIDEO_ID"],
        "source_title": top["SOURCE_TITLE"],
        "transcript_review": {"full_transcript_reviewed": True,
                              "timestamped_word_count": word_count},
        "clips": clips, "rejected_alternatives": [],
        "limitations": [limitations[i] for i in sorted(limitations)]
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--input", required=True)
    cli.add_argument("--output", required=True)
    args = cli.parse_args()
    try:
        result = parse_editorial_text(Path(args.input).read_text(encoding="utf-8"))
        out = Path(args.output)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    except (OSError, ParseError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    print(f"Validated {len(result['clips'])} clips; wrote {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
