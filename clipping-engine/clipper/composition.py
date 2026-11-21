"""Conservative adaptive composition and FFmpeg filter graph construction."""
def _clamp(v,low,high): return max(low,min(high,int(v)))
def select_composition(metadata,vision,requested="auto"):
    faces=vision.get("faces",[]) if vision.get("available") else []
    tracks=[f for f in faces if len(f.get("observations",[]))>=2]
    protected=vision.get("protected_regions",[])
    def overlaps(a,b):
        aa=a.get("observations",[]); bb=b.get("observations",[])
        if not aa or not bb: return False
        return max(min(x["time"] for x in aa),min(x["time"] for x in bb)) <= min(max(x["time"] for x in aa),max(x["time"] for x in bb))
    paired=any(overlaps(tracks[i],tracks[j]) for i in range(len(tracks)) for j in range(i+1,len(tracks)))
    if not paired and len(tracks)>1: tracks=[]
    if requested=="auto":
        if len(tracks)>=2 and paired and not protected: mode="split_vertical"
        elif len(tracks)==1 and tracks[0]["confidence"]>=.78 and not protected: mode="active_speaker"
        else: mode="fit"
    else: mode=requested
    if mode in {"active_speaker","split_vertical","split_horizontal","picture_in_picture"} and (not tracks or (mode.startswith("split") and len(tracks)<2)):
        mode="fit"
    return {"mode":mode,"face_tracks":tracks[:2],"protected_regions":protected,
            "fallback":"fit" if mode=="fit" else None}
def _face_center(track,metadata):
    c=track["center"]; return c["x"],c["y"]
def build_filter(metadata,vision,manifest,ass_path=None):
    width,height=manifest["width"],manifest["height"]
    selected=select_composition(metadata,vision,manifest.get("composition","auto"))
    mode=selected["mode"]; sw,sh=metadata["width"],metadata["height"]
    if mode=="active_speaker":
        cx,cy=_face_center(selected["face_tracks"][0],metadata)
        ratio=width/height
        cw=min(sw,sh*ratio); ch=min(sh,sw/ratio)
        x=_clamp(cx-cw/2,0,sw-cw); y=_clamp(cy-ch*.48,0,sh-ch)
        # Do not crop away any detected scoreboard/HUD/text protection boxes.
        for box in selected["protected_regions"]:
            bx=box["x"]+box["width"]/2; by=box["y"]+box["height"]/2
            if not (x<=bx<=x+cw and y<=by<=y+ch):
                mode="fit"; break
        if mode=="active_speaker":
            vf=f"crop={int(cw)}:{int(ch)}:{x}:{y},scale={width}:{height},setsar=1"
        else: vf=None
    else: vf=None
    if mode=="split_vertical":
        centers=[_face_center(t,metadata)[0] for t in selected["face_tracks"]]
        panel_ratio=(width/2)/height
        cw=min(sw,sh*panel_ratio); ch=min(sh,sw/panel_ratio)
        crops=[]
        for cx in centers:
            x=_clamp(cx-cw/2,0,sw-cw); y=_clamp(sh/2-ch/2,0,sh-ch)
            crops.append((x,y))
        if selected["protected_regions"]: mode="fit"
        else:
            vf=(f"[0:v]split=2[a][b];[a]crop={int(cw)}:{int(ch)}:{crops[0][0]}:{crops[0][1]},scale={width//2}:{height}[left];"
                f"[b]crop={int(cw)}:{int(ch)}:{crops[1][0]}:{crops[1][1]},scale={width-width//2}:{height}[right];"
                f"[left][right]hstack=inputs=2,setsar=1[v]")
    if mode=="split_horizontal":
        if len(selected["face_tracks"])<2 or selected["protected_regions"]: mode="fit"
        else:
            centers=[_face_center(t,metadata)[1] for t in selected["face_tracks"]]
            panel_ratio=width/(height/2); cw=min(sw,sh*panel_ratio); ch=min(sh,sw/panel_ratio)
            crops=[(0,_clamp(cy-ch/2,0,sh-ch)) for cy in centers]
            vf=(f"[0:v]split=2[a][b];[a]crop={int(cw)}:{int(ch)}:{crops[0][0]}:{crops[0][1]},scale={width}:{height//2}[top];"
                f"[b]crop={int(cw)}:{int(ch)}:{crops[1][0]}:{crops[1][1]},scale={width}:{height-height//2}[bottom];"
                f"[top][bottom]vstack=inputs=2,setsar=1[v]")
    if mode=="picture_in_picture":
        if not selected["face_tracks"]: mode="fit"
        else:
            cx,cy=_face_center(selected["face_tracks"][0],metadata)
            iw,ih=width//3,height//3
            vf=(f"[0:v]split=2[base][inset];[base]scale={width}:{height}:force_original_aspect_ratio=decrease,"
                f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2[bg];[inset]crop={min(sw,sh)}:{min(sw,sh)}:"
                f"{_clamp(cx-min(sw,sh)/2,0,sw-min(sw,sh))}:{_clamp(cy-min(sw,sh)/2,0,sh-min(sw,sh))},"
                f"scale={iw}:{ih}[small];[bg][small]overlay=W-w-24:24,setsar=1[v]")
    if mode=="fit" or vf is None:
        if sw/sh != width/height:
            vf=f"split=2[bg][fg];[bg]scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height},boxblur=24:2[blur];[fg]scale={width}:{height}:force_original_aspect_ratio=decrease[fit];[blur][fit]overlay=(W-w)/2:(H-h)/2,setsar=1"
        else: vf=f"scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1"
        vf=f"[0:v]{vf}[v]"
    if ass_path:
        # subtitles filter is appended as a second video stage; ffmpeg filter_complex labels output.
        escaped=str(ass_path).replace("\\","/").replace(":","\\:")
        vf=f"[v]subtitles='{escaped}'[outv]"
        return vf,"[outv]",selected
    return vf,"[v]",selected
