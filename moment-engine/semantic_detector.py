#!/usr/bin/env python3
"""CPU-local semantic/storytelling candidate scorer.

Uses the quantized ONNX export of all-MiniLM-L6-v2. It is an embedding model,
not a generative LLM: it scores transcript windows against explicit narrative
patterns and combines that with transparent linguistic cues. It does not
transcribe audio or claim to verify factual truth.
"""
from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

MODEL_REPO = "Xenova/all-MiniLM-L6-v2"
MODEL_FILES = {
    "model.onnx": "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/onnx/model_quantized.onnx",
    "tokenizer.json": "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/tokenizer.json",
}
PROTOTYPES = {
    "curiosity": "A compelling unanswered question, mystery, surprising setup, or curiosity gap that makes a viewer want to hear the explanation.",
    "reveal": "A surprising reveal, unexpected twist, counterintuitive fact, reversal, or result that changes what the listener expected.",
    "story": "A personal anecdote or narrative with a person, situation, challenge, sequence of events, and meaningful outcome or lesson.",
    "conflict": "A disagreement, debate, tension, opposing viewpoints, confrontation, or a difficult decision with stakes.",
    "payoff": "A satisfying punchline, clever response, emotional payoff, conclusion, lesson, or resolution to something established earlier.",
    "insight": "A clear useful explanation, practical advice, an illuminating observation, or a concise insight that changes how someone understands a topic.",
    "emotion": "A sincere emotional reaction, humorous moment, excitement, disbelief, empathy, or expressive human response.",
}
HOOK_RE = re.compile(r"\b(what if|the truth is|here'?s why|i never|i used to|the problem|the thing is|imagine|turns out|believe it or not|the reason)\b", re.I)
CONTRAST_RE = re.compile(r"\b(but|however|although|instead|except|yet|actually|rather than|on the other hand)\b", re.I)
STORY_RE = re.compile(r"\b(when i|one day|years ago|last year|then we|after that|at first|eventually|suddenly|because of that)\b", re.I)
PAYOFF_RE = re.compile(r"[!?]|\b(so that'?s|that'?s why|which means|the lesson|in the end|long story short)\b", re.I)
NUMBER_RE = re.compile(r"\b\d+(?:\.\d+)?%?\b")


def _download(url: str, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.stat().st_size > 1024:
        return
    request = urllib.request.Request(url, headers={"User-Agent": "moment-engine/0.1"})
    with urllib.request.urlopen(request, timeout=90) as response, path.open("wb") as output:
        while True:
            chunk = response.read(1024 * 1024)
            if not chunk:
                break
            output.write(chunk)
    if path.stat().st_size <= 1024:
        path.unlink(missing_ok=True)
        raise RuntimeError(f"Model download appears incomplete: {path.name}")


class LocalSemanticModel:
    def __init__(self, cache_dir: Path):
        try:
            import onnxruntime as ort
            from tokenizers import Tokenizer
        except ImportError as exc:
            raise RuntimeError("Install moment-engine/requirements-semantic.txt first") from exc
        model_dir = cache_dir / "all-MiniLM-L6-v2"
        for filename, url in MODEL_FILES.items():
            _download(url, model_dir / filename)
        self.tokenizer = Tokenizer.from_file(str(model_dir / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=256)
        self.tokenizer.enable_padding(length=256)
        options = ort.SessionOptions()
        options.intra_op_num_threads = max(1, min(4, __import__("os").cpu_count() or 1))
        options.inter_op_num_threads = 1
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        self.session = ort.InferenceSession(
            str(model_dir / "model.onnx"),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self.input_names = {item.name for item in self.session.get_inputs()}
        self.output_name = self.session.get_outputs()[0].name

    def embed(self, texts: list[str]):
        import numpy as np
        if not texts:
            return np.zeros((0, 384), dtype=np.float32)
        encodings = [self.tokenizer.encode(text[:4000]) for text in texts]
        ids = np.asarray([e.ids for e in encodings], dtype=np.int64)
        masks = np.asarray([e.attention_mask for e in encodings], dtype=np.int64)
        feeds: dict[str, Any] = {"input_ids": ids, "attention_mask": masks}
        if "token_type_ids" in self.input_names:
            feeds["token_type_ids"] = np.asarray([e.type_ids for e in encodings], dtype=np.int64)
        hidden = self.session.run([self.output_name], feeds)[0]
        mask = masks.astype(np.float32)[..., None]
        pooled = (hidden * mask).sum(axis=1) / np.maximum(mask.sum(axis=1), 1e-9)
        norms = np.linalg.norm(pooled, axis=1, keepdims=True)
        return pooled / np.maximum(norms, 1e-12)


def load_segments(path: Path) -> list[dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    raw = data.get("segments", data if isinstance(data, list) else [])
    segments = []
    for item in raw:
        try:
            start, end = float(item["start"]), float(item["end"])
            text = str(item.get("text", "")).strip()
        except (KeyError, TypeError, ValueError):
            continue
        if start >= 0 and end > start and text:
            segments.append({"start": start, "end": end, "text": text})
    return sorted(segments, key=lambda x: x["start"])


def make_windows(segments: list[dict[str, Any]], target_seconds: float = 35.0, overlap_seconds: float = 10.0):
    windows = []
    index = 0
    while index < len(segments):
        start_index = index
        start = segments[index]["start"]
        end = start
        texts = []
        while index < len(segments) and (end - start < target_seconds or not texts):
            texts.append(segments[index]["text"])
            end = segments[index]["end"]
            index += 1
        text = " ".join(texts).strip()
        if text:
            windows.append({"start": start, "end": end, "text": text, "segment_count": len(texts)})
        if index >= len(segments):
            break
        next_start = end - overlap_seconds
        next_index = index
        while next_index > start_index and segments[next_index - 1]["start"] > next_start:
            next_index -= 1
        index = max(start_index + 1, next_index)
    return windows


def lexical_features(text: str) -> dict[str, float]:
    words = re.findall(r"\b[\w']+\b", text.lower())
    count = max(1, len(words))
    question = float("?" in text)
    exclamation = float("!" in text)
    return {
        "hook": min(1.0, len(HOOK_RE.findall(text)) / 2.0),
        "contrast": min(1.0, len(CONTRAST_RE.findall(text)) / 2.0),
        "story_sequence": min(1.0, len(STORY_RE.findall(text)) / 2.0),
        "payoff_cue": min(1.0, len(PAYOFF_RE.findall(text)) / 2.0),
        "question": question,
        "expressive_punctuation": max(question, exclamation),
        "concreteness": min(1.0, len(NUMBER_RE.findall(text)) / 2.0),
        "length_quality": min(1.0, len(words) / 65.0),
    }


def score_windows(windows: list[dict[str, Any]], model: LocalSemanticModel) -> list[dict[str, Any]]:
    import numpy as np
    prototype_names = list(PROTOTYPES)
    prototype_vectors = model.embed(list(PROTOTYPES.values()))
    window_vectors = model.embed([w["text"] for w in windows])
    results = []
    for window, vector in zip(windows, window_vectors):
        similarities = np.clip(prototype_vectors @ vector, -1.0, 1.0)
        # Map cosine similarity to a conservative 0..1 relevance score.
        semantic = {name: float(max(0.0, min(1.0, (float(sim) - 0.15) / 0.65)))
                    for name, sim in zip(prototype_names, similarities)}
        features = lexical_features(window["text"])
        semantic_score = (
            semantic["story"] * 0.22 + semantic["reveal"] * 0.18 +
            semantic["payoff"] * 0.16 + semantic["curiosity"] * 0.14 +
            semantic["conflict"] * 0.10 + semantic["insight"] * 0.12 +
            semantic["emotion"] * 0.08
        )
        cue_score = (
            features["hook"] * 0.20 + features["contrast"] * 0.16 +
            features["story_sequence"] * 0.22 + features["payoff_cue"] * 0.18 +
            features["question"] * 0.08 + features["concreteness"] * 0.08 +
            features["length_quality"] * 0.08
        )
        score = 0.78 * semantic_score + 0.22 * cue_score
        results.append({
            **{k: window[k] for k in ("start", "end", "text", "segment_count")},
            "score": round(float(score), 4),
            "semantic_score": round(float(semantic_score), 4),
            "semantic_matches": {k: round(v, 4) for k, v in semantic.items()},
            "linguistic_cues": features,
        })
    return sorted(results, key=lambda x: x["score"], reverse=True)


def select_diverse(ranked: list[dict[str, Any]], limit: int = 12, overlap_ratio: float = 0.5):
    selected = []
    for item in ranked:
        overlaps = False
        for previous in selected:
            intersection = max(0.0, min(item["end"], previous["end"]) - max(item["start"], previous["start"]))
            shorter = min(item["end"] - item["start"], previous["end"] - previous["start"])
            if shorter > 0 and intersection / shorter > overlap_ratio:
                overlaps = True
                break
        if not overlaps:
            selected.append(item)
        if len(selected) >= limit:
            break
    return selected


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, help="JSON containing timestamped transcript segments")
    parser.add_argument("--output", type=Path, default=Path("semantic-candidates.json"))
    parser.add_argument("--cache-dir", type=Path, default=Path(".cache/models"))
    parser.add_argument("--top-k", type=int, default=12)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    started = time.monotonic()
    if args.self_test:
        segments = [
            {"start": 0, "end": 4, "text": "I never expected this to happen when I started the business."},
            {"start": 4, "end": 9, "text": "At first we had no customers, but one day everything changed."},
            {"start": 9, "end": 15, "text": "A customer came in and told us something unbelievable."},
            {"start": 15, "end": 21, "text": "It turns out our biggest problem was actually our best opportunity."},
            {"start": 21, "end": 27, "text": "That is why I tell everyone to listen before making assumptions."},
            {"start": 27, "end": 33, "text": "The lesson changed how we work."},
        ]
    else:
        if not args.input:
            parser.error("--input is required unless --self-test is used")
        segments = load_segments(args.input)
    if not segments:
        raise SystemExit("No valid timestamped transcript segments found.")
    model = LocalSemanticModel(args.cache_dir)
    windows = make_windows(segments)
    ranked = score_windows(windows, model)
    selected = select_diverse(ranked, args.top_k)
    result = {
        "schema_version": "1.0",
        "model": MODEL_REPO,
        "inference": "local_onnx_cpu",
        "transcript_segments": len(segments),
        "candidate_windows": len(windows),
        "selected_count": len(selected),
        "elapsed_seconds": round(time.monotonic() - started, 3),
        "candidates": selected,
        "notes": [
            "Semantic similarity is a ranking signal, not a factual or virality guarantee.",
            "Final opening and ending boundaries must be corrected in the separate boundary stage.",
            "No replay heatmap, audio loudness, or visual signal is included in this component."
        ],
    }
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: result[k] for k in ("model", "inference", "transcript_segments", "candidate_windows", "selected_count", "elapsed_seconds")}, indent=2))
    for rank, item in enumerate(selected[:5], 1):
        print(f"#{rank} {item['start']:.2f}-{item['end']:.2f}s score={item['score']:.3f} {item['text'][:180]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
