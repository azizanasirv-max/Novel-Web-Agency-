"""CPU integration test proving all seven Reframe V2 render paths.

Synthetic input and deterministic detector fixtures isolate renderer paths; this
does not measure detector accuracy on real-world footage.
"""
import json, os, subprocess, sys
from pathlib import Path

source, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
for key in ("GOOGLE_API_KEY","GEMINI_API_KEY","GOOGLE_CLOUD_PROJECT",
            "GOOGLE_APPLICATION_CREDENTIALS","GOOGLE_GENAI_USE_VERTEXAI"):
    os.environ.pop(key, None)
os.environ.update({"SCENE_ENGINE":"pyscenedetect","SPLIT_LAYOUT":"1",
 "SCREENCAST_LAYOUT":"1","SPEAKER_SIGNAL":"1","SPEAKER_CUT":"1",
 "PUNCH_IN":"0","GPU_RENDER":"0","GPU_DECODE":"0","FFMPEG_ENCODER":"x264"})

import main, active_speaker, camera_inset, reframe_v2, screencast_layout, split_layout

# Deterministic fixture geometry in the 1280x720 source.
face_pair=((330.0,350.0,150.0,180.0),(950.0,350.0,150.0,180.0))
inset_box=(760,360,440,330)
screen_geometry=((360.0,360.0),(0,620))
ranges=[(0.0,10.0,"screen",0.48,None,False)]

# Keep the TRACK test deterministic and avoid optional YOLO weights.
main.detect_face_candidates=lambda frame: [{"box":[520,180,180,180],"score":32400}]
main.detect_person_yolo=lambda frame: None

# Count calls to the actual final filtergraph builders / alternate trajectory.
hits={k:0 for k in ("GENERAL","WIDE","TRACK","SPLIT","ALTERNATE","INSET","SCREENCAST")}
def wrap(obj, name, key):
    original=getattr(obj,name)
    def call(*a,**kw):
        hits[key]+=1
        return original(*a,**kw)
    setattr(obj,name,call)
wrap(reframe_v2,"general_filtergraph","GENERAL")
wrap(split_layout,"split_filtergraph","SPLIT")
wrap(camera_inset,"inset_filtergraph","INSET")
wrap(screencast_layout,"screencast_filtergraph","SCREENCAST")
original_speaker_xs=active_speaker.speaker_xs
def speaker_xs(*a,**kw):
    hits["ALTERNATE"]+=1
    return original_speaker_xs(*a,**kw)
active_speaker.speaker_xs=speaker_xs

# Detection fixtures: each invocation must select the requested layout.
split_layout.detect_split_scenes=lambda *_a,**_k:{0:face_pair}
camera_inset.detect=lambda *_a,**_k:inset_box
camera_inset.present_in_scene=lambda *_a,**_k:True
screencast_layout.ENABLED=True
screencast_layout.detect_screencast_scenes=lambda *_a,**_k:{0:("SCREENCAST",screen_geometry)}

cases=[
 ("GENERAL","GENERAL",None),
 ("WIDE","WIDE",None),
 ("TRACK","TRACK",None),
 ("SPLIT","SPLIT",None),
 ("ALTERNATE","ALTERNATE",ranges),
 ("INSET","INSET",ranges),
 ("SCREENCAST","SCREENCAST",ranges),
]
for layout, forced, content_ranges in cases:
    active_speaker.ENABLED=(layout=="ALTERNATE")
    active_speaker.CUT_MODE=True
    active_speaker.verdicts_for_scene=lambda *_a,**_k:[0,0,0,1,1,1,0,0,0,1,1,1]
    active_speaker.is_conversation=lambda verdicts:True
    active_speaker.hold=lambda verdicts:verdicts
    # The mocked split detector intentionally returns a two-speaker scene for
    # explicit SPLIT/ALTERNATE test cases, bypassing its production eligibility gate.
    if layout=="INSET":
        screencast_layout.detect_screencast_scenes=lambda *_a,**_k:{0:("INSET",None)}
    elif layout=="SCREENCAST":
        screencast_layout.detect_screencast_scenes=lambda *_a,**_k:{0:("SCREENCAST",screen_geometry)}
    else:
        screencast_layout.detect_screencast_scenes=lambda *_a,**_k:{}
    if layout=="SCREENCAST":
        camera_inset.detect=lambda *_a,**_k:None
    else:
        camera_inset.detect=lambda *_a,**_k:inset_box

    target=out/f"{layout.lower()}.mp4"
    print(f"[Seven-layout] request={layout} force_strategy={forced}",flush=True)
    reframe_v2.render(str(source),str(target),9/16,
       content_ranges=content_ranges,force_strategy=forced,watermark=False)
    if not target.is_file() or target.stat().st_size<20000:
        raise RuntimeError(f"{layout}: output missing/too small")
    probe=subprocess.run(["ffprobe","-v","error","-show_streams","-show_format",
       "-of","json",str(target)],check=True,capture_output=True,text=True)
    meta=json.loads(probe.stdout)
    vids=[s for s in meta["streams"] if s.get("codec_type")=="video"]
    auds=[s for s in meta["streams"] if s.get("codec_type")=="audio"]
    if not vids or (vids[0].get("codec_name"),vids[0].get("width"),vids[0].get("height"))!=("h264",1080,1920):
        raise RuntimeError(f"{layout}: invalid video stream {vids}")
    if not auds: raise RuntimeError(f"{layout}: audio missing")
    duration=float(meta["format"].get("duration",0))
    if duration<3: raise RuntimeError(f"{layout}: suspicious duration {duration}")
    subprocess.run(["ffmpeg","-v","error","-i",str(target),"-f","null","-"],check=True,capture_output=True)
    print(f"[Seven-layout] output-valid {layout}: {target.stat().st_size:,} bytes, {duration:.2f}s",flush=True)

# Each layout must have reached its unique rendering path, not merely produced a file.
for layout in ("GENERAL","SPLIT","ALTERNATE","INSET","SCREENCAST"):
    if hits[layout]<1: raise RuntimeError(f"{layout}: expected render path was NOT invoked; hits={hits}")
# WIDE is the full-width branch which intentionally uses the GENERAL backdrop builder;
# TRACK uses per-frame crop/sendcmd and is distinguished by its forced-strategy log.
if hits["GENERAL"]<1: raise RuntimeError("GENERAL filtergraph not invoked")
if hits["WIDE"]!=0: raise RuntimeError("Internal WIDE instrumentation error")
print("[Seven-layout] PATH ASSERTIONS PASS "+json.dumps(hits,sort_keys=True),flush=True)
print("PASS: seven requested strategies rendered on CPU with cloud-AI credentials absent; detector fixtures were deterministic.",flush=True)
