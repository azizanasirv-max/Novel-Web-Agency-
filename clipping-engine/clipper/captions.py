"""Campaign-themed ASS captions with word-by-word karaoke timing."""
import re
PRESETS={
 "bold_pop":{"font":"Arial","size":68,"primary":"&H00FFFFFF","highlight":"&H0000D7FF","outline":5,"shadow":2,"bold":1},
 "minimal":{"font":"Arial","size":48,"primary":"&H00FFFFFF","highlight":"&H0000FFFF","outline":2,"shadow":1,"bold":0},
 "podcast":{"font":"Arial","size":58,"primary":"&H00FFFFFF","highlight":"&H0000D7FF","outline":4,"shadow":2,"bold":1},
 "gaming":{"font":"Arial","size":62,"primary":"&H0000FFFF","highlight":"&H0000D7FF","outline":5,"shadow":3,"bold":1},
 "clean":{"font":"Arial","size":52,"primary":"&H00FFFFFF","highlight":"&H0000FFFF","outline":3,"shadow":1,"bold":1},
}
def _ass_time(seconds):
    seconds=max(0,seconds); h=int(seconds//3600); m=int(seconds%3600//60); s=seconds%60
    return f"{h}:{m:02d}:{s:05.2f}"
def _escape(text): return str(text).replace("\\","\\\\").replace("{","(").replace("}",")").replace("\n"," ")
def write_ass(path,segments,clip_start,clip_end,width,height,style="bold_pop",position="bottom",speaker_labels=True):
    preset={**PRESETS.get(style,PRESETS["bold_pop"])}
    align={"bottom":2,"middle":5,"top":8}.get(position,2)
    margin= int(height*.10)
    lines=["[Script Info]","ScriptType: v4.00+","PlayResX: "+str(width),"PlayResY: "+str(height),"WrapStyle: 2","ScaledBorderAndShadow: yes","",
      "[V4+ Styles]","Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
      f"Style: Default,{preset['font']},{preset['size']},{preset['primary']},{preset['highlight']},&H90000000,&H70000000,{preset['bold']},0,1,{preset['outline']},{preset['shadow']},{align},60,60,{margin},1","",
      "[Events]","Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]
    for seg in segments:
        start=max(clip_start,float(seg.get("start",0))); end=min(clip_end,float(seg.get("end",0)))
        if end<=start: continue
        words=re.findall(r"\S+",_escape(seg.get("text","")))
        if not words: continue
        speaker=seg.get("speaker_id")
        if speaker and speaker_labels: words=[f"[{speaker}]"]+words
        # Split long speech into readable chunks of at most six words.
        for offset in range(0,len(words),6):
            chunk=words[offset:offset+6]
            a=start+(end-start)*offset/len(words); b=start+(end-start)*min(offset+6,len(words))/len(words)
            durations=[max(1,int((b-a)*100/len(chunk))) for _ in chunk]
            karaoke=" ".join(f"{{\\k{d}}}{word}" for word,d in zip(chunk,durations))
            lines.append(f"Dialogue: 0,{_ass_time(a-clip_start)},{_ass_time(b-clip_start)},Default,,0,0,0,,{karaoke}")
    path.write_text("\n".join(lines)+"\n",encoding="utf-8")
    return path
