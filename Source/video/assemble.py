"""Join the recorded scenes (scenes/), the narration (synth.py) and Hebrew subtitles into the tutorial video.
Usage: python assemble.py   (after record.py and synth.py; writes FlowChartCreation_Tutorial_HE_v<VERSION>.mp4 here)"""
import json, subprocess, numpy as np, soundfile as sf, os
V = os.path.dirname(os.path.abspath(__file__)); os.chdir(V)
VER = open(os.path.join(V, '..', 'VERSION')).read().strip()
orig = json.load(open(f'{V}/scenes/durations.json'))
voice = json.load(open('voice.json'))
ORDER = list(orig)
LEAD, TAIL = 0.5, 0.8
TOP = {"02_overview", "09_export", "10_share"}   # English caption sits at the bottom there
os.makedirs('ext', exist_ok=True)
starts, t = {}, 0.0
for n in ORDER:
    real = float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f'{V}/scenes/{n}.mp4']))
    need = LEAD + voice[n]['dur'] + TAIL
    L = max(real, need)
    pad = L - real
    vf = f'tpad=stop_mode=clone:stop_duration={pad:.3f}' if pad > 0.02 else 'null'
    subprocess.run(['ffmpeg','-y','-v','error','-i',f'{V}/scenes/{n}.mp4','-vf',vf,'-an','-c:v','libx264',
                    '-preset','veryfast','-crf','24','-tune','stillimage','-pix_fmt','yuv420p','-r','30',f'ext/{n}.mp4'], check=True)
    L = float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f'ext/{n}.mp4']))
    starts[n] = t; t += L
    print(n, f'{real:.2f} -> {L:.2f}')
total = t
open('ext/list.txt','w').write(''.join(f"file '{n}.mp4'\n" for n in ORDER))
subprocess.run(['ffmpeg','-y','-v','error','-f','concat','-safe','0','-i','ext/list.txt','-c','copy','ext/video.mp4'], check=True)

# narration track
sr = voice[ORDER[0]]['sr']
track = np.zeros(int((total+0.5)*sr), np.float32)
for n in ORDER:
    a, _ = sf.read(f'{n}.wav', dtype='float32')
    i = int((starts[n]+LEAD)*sr); track[i:i+len(a)] += a
sf.write('ext/narration.wav', track, sr)

# subtitles: merge very short sentences with the next one
cues = []
for n in ORDER:
    segs = voice[n]['segs']; merged = []
    for s in segs:
        if merged and (merged[-1][1]-merged[-1][0] < 1.2):
            merged[-1] = [merged[-1][0], s[1], merged[-1][2] + ' ' + s[2]]
        else:
            merged.append(list(s))
    for k, (a, b, txt) in enumerate(merged):
        st = starts[n]+LEAD+a
        en = starts[n]+LEAD+b + (0.25 if k < len(merged)-1 else 0.6)
        cues.append((st, en, txt, n in TOP))
def ts_srt(x): h=int(x//3600); m=int(x%3600//60); s=x%60; return f'{h:02}:{m:02}:{int(s):02},{int(round((s%1)*1000))%1000:03}'
def ts_ass(x): h=int(x//3600); m=int(x%3600//60); s=x%60; return f'{h}:{m:02}:{s:05.2f}'
with open('ext/FlowChartCreation_Tutorial_he.srt','w',encoding='utf-8-sig') as f:
    for i,(a,b,txt,_) in enumerate(cues,1): f.write(f'{i}\n{ts_srt(a)} --> {ts_srt(b)}\n{txt}\n\n')
ass = """[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 810
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Bot,DejaVu Sans,29,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,1,0,0,0,100,100,0,0,1,0,0,2,40,40,27,-1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
for a,b,txt,top in cues:
    ass += f"Dialogue: 0,{ts_ass(a)},{ts_ass(b)},Bot,,0,0,0,,{txt}\n"
open('ext/subs.ass','w',encoding='utf-8').write(ass)

out = f'{V}/FlowChartCreation_Tutorial_HE_v{VER}.mp4'
subprocess.run(['ffmpeg','-y','-v','error','-i','ext/video.mp4','-i','ext/narration.wav',
    '-vf','pad=1280:810:0:0:color=0x0b0f1a,drawbox=x=0:y=720:w=1280:h=2:color=0x2a3350:t=fill,subtitles=ext/subs.ass','-c:v','libx264','-preset','veryfast','-crf','26','-tune','stillimage','-pix_fmt','yuv420p',
    '-c:a','aac','-b:a','64k','-ac','1','-ar','44100','-shortest','-movflags','+faststart',out], check=True)
json.dump({"starts": starts, "total": total}, open('ext/timeline.json','w'), indent=1)
print('total', round(total,2), 'size', os.path.getsize(out))
