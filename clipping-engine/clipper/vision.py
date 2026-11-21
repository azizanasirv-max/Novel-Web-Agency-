"""Optional sampled-frame vision: scene cuts, face tracks and OCR/HUD protection."""
from collections import defaultdict
def analyze_video(path, sample_interval=1.5, max_samples=180):
    try:
        import cv2
    except ImportError:
        return {"available":False,"reason":"install the optional vision extra","scene_cuts":[],"faces":[],"protected_regions":[]}
    cap=cv2.VideoCapture(str(path))
    if not cap.isOpened(): return {"available":False,"reason":"OpenCV could not open source","scene_cuts":[],"faces":[],"protected_regions":[]}
    fps=cap.get(cv2.CAP_PROP_FPS) or 25
    total=cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    duration=total/fps if fps else 0
    interval=max(sample_interval,duration/max_samples if duration else sample_interval)
    cascade=cv2.CascadeClassifier(cv2.data.haarcascades+"haarcascade_frontalface_default.xml")
    samples=[]; previous=None; cuts=[]; faces=[]; protected=[]
    try:
        import pytesseract
        ocr_available=True
    except ImportError: ocr_available=False
    t=0.0
    while t<duration and len(samples)<max_samples:
        cap.set(cv2.CAP_PROP_POS_MSEC,t*1000)
        ok,frame=cap.read()
        if not ok: break
        height,width=frame.shape[:2]
        small=cv2.resize(frame,(max(1,width//2),max(1,height//2)))
        gray=cv2.cvtColor(small,cv2.COLOR_BGR2GRAY)
        hist=cv2.calcHist([gray],[0],None,[32],[0,256]); cv2.normalize(hist,hist)
        if previous is not None and cv2.compareHist(previous,hist,cv2.HISTCMP_BHATTACHARYYA)>.48: cuts.append(round(t,3))
        previous=hist
        detections=cascade.detectMultiScale(gray,scaleFactor=1.1,minNeighbors=5,minSize=(24,24))
        for x,y,w,h in detections:
            faces.append({"time":round(t,3),"x":int(x*2),"y":int(y*2),"width":int(w*2),"height":int(h*2),"confidence":0.55})
        if ocr_available:
            try:
                data=pytesseract.image_to_data(frame,output_type=pytesseract.Output.DICT,config="--psm 11")
                for i,word in enumerate(data["text"]):
                    word=word.strip()
                    if word and int(data["conf"][i])>=45:
                        x,y,w,h=[int(data[k][i]) for k in ("left","top","width","height")]
                        # Text near borders is likely scoreboard, HUD, subtitles or UI content.
                        if y<height*.18 or y>height*.78 or x<width*.08 or x>width*.82:
                            protected.append({"time":round(t,3),"x":x,"y":y,"width":w,"height":h,"text":word,"kind":"edge_text"})
        samples.append(t); t+=interval
    cap.release()
    # Greedy temporal grouping produces stable track IDs; this is tracking, not biometric identity.
    tracks=[]
    for face in faces:
        best=None; best_dist=10**9
        for track in tracks:
            last=track["observations"][-1]
            if face["time"]-last["time"]>interval*2.2: continue
            cx=face["x"]+face["width"]/2; cy=face["y"]+face["height"]/2
            lx=last["x"]+last["width"]/2; ly=last["y"]+last["height"]/2
            dist=((cx-lx)**2+(cy-ly)**2)**.5
            if dist<best_dist and dist<max(face["width"],face["height"])*2: best,best_dist=track,dist
        if best is None: tracks.append({"track_id":f"face-{len(tracks)+1}","observations":[face]})
        else: best["observations"].append(face)
    for track in tracks:
        obs=track["observations"]; track["confidence"]=min(.95,.45+len(obs)*.04)
        track["center"]={"x":sum(o["x"]+o["width"]/2 for o in obs)/len(obs),"y":sum(o["y"]+o["height"]/2 for o in obs)/len(obs)}
    return {"available":True,"reason":None,"scene_cuts":sorted(set(cuts)),"faces":tracks,
            "protected_regions":protected,"frame_size":None}
