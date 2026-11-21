import json
from pathlib import Path
import pytest
from clipper.schemas import CampaignManifest
from clipper import db
from clipper.highlights import Candidate, rank_candidates, transcript_candidates
from clipper.layout import choose_layout

def manifest(**overrides):
    data={"campaign_id":"test-campaign","name":"Test Campaign","source_rights_confirmed":True}
    data.update(overrides)
    return CampaignManifest.model_validate(data)

def test_manifest_rejects_bad_campaign_id():
    with pytest.raises(ValueError): manifest(campaign_id="../main")

def test_manifest_rejects_invalid_duration_range():
    with pytest.raises(ValueError): manifest(min_clip_seconds=60,max_clip_seconds=20)

def test_campaign_and_job_database_isolated(tmp_path):
    path=tmp_path/"isolated.sqlite3"
    db.init_db(path)
    db.create_campaign(manifest().model_dump(),path)
    job_id=db.create_job("test-campaign",None,"https://example.com/video.mp4",path)
    job=db.get_job(job_id,path)
    assert job["status"]=="queued"
    assert job["campaign_id"]=="test-campaign"
    assert db.claim_next(path)==job_id
    assert db.get_job(job_id,path)["status"]=="queued" or db.get_job(job_id,path)["stage"]=="ingesting"

def test_transcript_candidate_uses_word_timestamps():
    segments=[{"start":0,"end":12,"text":"This is a coherent moment!"},
              {"start":12.2,"end":26,"text":"And here is the useful payoff."}]
    result=transcript_candidates(segments,40,10,35)
    assert result
    assert result[0].start <= 0.1
    assert result[0].end <= 40

def test_overlap_suppression():
    result=rank_candidates([Candidate(0,30,.8,"a"),Candidate(2,28,.9,"b"),Candidate(40,60,.7,"c")])
    assert len(result)==2

def test_layout_never_destructively_crops():
    result=choose_layout(1920,1080,1080,1920)
    assert result["crop_allowed"] is False
    assert result["mode"]=="fit_blurred_background"
    assert result["policy"]=="preserve_full_source"

def test_energy_candidates_returns_valid_windows():
    from clipper.highlights import energy_candidates
    result=energy_candidates([(0,.1),(5,.8),(40,.6)],100,10,30)
    assert result
    assert all(item.end-item.start >= 10 for item in result)

def test_ffmpeg_render_preserves_full_frame_in_vertical_output(tmp_path):
    import subprocess
    from clipper.media import probe
    from clipper.worker import render_clip
    source=tmp_path/"source.mp4"
    target=tmp_path/"vertical.mp4"
    subprocess.run([
        "ffmpeg","-y","-v","error",
        "-f","lavfi","-i","testsrc2=size=640x360:rate=24:duration=16",
        "-f","lavfi","-i","sine=frequency=440:duration=16",
        "-shortest","-c:v","libx264","-pix_fmt","yuv420p","-c:a","aac",str(source)
    ],check=True)
    metadata=probe(source)
    campaign={"width":360,"height":640}
    render_clip(source,target,1,13,campaign,metadata)
    result=probe(target)
    assert result["width"]==360
    assert result["height"]==640
    assert result["has_audio"] is True
    assert 11.5 <= result["duration"] <= 12.5

def test_semantic_highlights_reward_hook_and_payoff():
    from clipper.semantic import semantic_candidates
    rows=[
      {"start":0,"end":5,"text":"You won't believe the mistake people make."},
      {"start":5,"end":12,"text":"The reason is actually very simple."},
      {"start":12,"end":20,"text":"And here's the result that changes everything!"},
      {"start":20,"end":28,"text":"This is the final explanation."}
    ]
    result=semantic_candidates(rows,40,15,35)
    assert result
    assert all(0<=r.start<r.end<=40 for r in result)
    assert any("semantic_hook_payoff" in r.reason for r in result)

def test_speaker_assignment_matches_diarization_segments():
    from clipper.diarization import attach_speakers
    rows=[{"start":1,"end":3,"text":"hello"},{"start":3,"end":5,"text":"there"}]
    diar={"segments":[{"start":0,"end":2.9,"speaker_id":"SPEAKER_00"},{"start":3,"end":6,"speaker_id":"SPEAKER_01"}]}
    result=attach_speakers(rows,diar)
    assert [x["speaker_id"] for x in result]==["SPEAKER_00","SPEAKER_01"]

def test_caption_file_contains_karaoke_events(tmp_path):
    from clipper.captions import write_ass
    target=tmp_path/"captions.ass"
    write_ass(target,[{"start":1,"end":4,"text":"This is an important caption!","speaker_id":"SPEAKER_00"}],0,5,1080,1920,style="gaming")
    content=target.read_text()
    assert "[Events]" in content
    assert "\\k" in content
    assert "SPEAKER_00" in content

def test_composition_falls_back_when_faces_not_confident_or_hud_detected():
    from clipper.composition import select_composition
    result=select_composition({"width":1920,"height":1080},{"available":True,"faces":[{"confidence":.5,"observations":[{"time":0},{"time":1}]}],"protected_regions":[{"x":1,"y":1,"width":20,"height":10}]})
    assert result["mode"]=="fit"

def test_campaign_exposes_composition_and_caption_presets():
    data=manifest(composition="split_vertical",caption_theme="gaming",caption_position="top")
    assert data.composition=="split_vertical"
    assert data.caption_theme=="gaming"

def test_scene_boundary_is_used_as_a_semantic_signal():
    from clipper.semantic import semantic_candidates
    rows=[
      {"start":1,"end":4,"text":"This is a surprising thing you need to know."},
      {"start":4,"end":9,"text":"The reason is that the system works differently."},
      {"start":9,"end":15,"text":"And this is the result that matters most."},
      {"start":15,"end":20,"text":"That is the final takeaway."}
    ]
    result=semantic_candidates(rows,30,12,25,scene_cuts=[1.0,15.0])
    assert result
    assert any("scene_boundary" in c.reason for c in result)

def test_split_screen_requires_simultaneous_face_tracks():
    from clipper.composition import select_composition
    vision={"available":True,"protected_regions":[],"faces":[
      {"confidence":.9,"center":{"x":300,"y":400},"observations":[{"time":0},{"time":1},{"time":2}]},
      {"confidence":.9,"center":{"x":1300,"y":400},"observations":[{"time":5},{"time":6},{"time":7}]}
    ]}
    result=select_composition({"width":1920,"height":1080},vision)
    assert result["mode"]=="fit"

def test_speaker_diarization_never_requires_huggingface_token(monkeypatch,tmp_path):
    from clipper.diarization import diarize, attach_speakers
    monkeypatch.delenv("HF_TOKEN",raising=False)
    monkeypatch.delenv("HUGGINGFACE_TOKEN",raising=False)
    result=diarize(tmp_path/"not-needed.mp4")
    assert result["available"] is False
    assert "token" in result["reason"].lower()
    words=attach_speakers([{"start":0,"end":1,"text":"hello"}],result)
    assert words[0]["speaker_id"] is None
