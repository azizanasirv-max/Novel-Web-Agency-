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
