"""Speak video/script.py with the IsraWave Hebrew voice -> one .wav per scene + voice.json (timings).
Voice files (not included): israwave.onnx + espeak-ng-data from github.com/thewh1teagle/israwave releases (v0.1.0).
Usage: FCC_TTS=<folder with the voice files> python synth.py"""
import os, sys, json, re, types, numpy as np, soundfile as sf
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); os.chdir(os.path.dirname(os.path.abspath(__file__)))
sys.modules.setdefault('sounddevice', types.ModuleType('sounddevice'))   # israwave imports it for playback only
from script import SCRIPT
from israwave import IsraWave
TT = os.path.join(os.environ.get('FCC_TTS', os.path.expanduser('~/tts')), '')
tts = IsraWave(TT+'israwave.onnx', TT+'espeak-ng-data')
SPLIT = r'(?<=[.!?:])\s+'
GAP = 0.25
out = {}
for name, he, ipa in SCRIPT:
    ip = [p for p in re.split(SPLIT, ipa) if p.strip()]
    hp = [p for p in re.split(SPLIT, he) if p.strip()]
    assert len(ip) == len(hp), (name, ip, hp)
    chunks, segs, t = [], [], 0.0
    for i, (p, h) in enumerate(zip(ip, hp)):
        w = tts.create(p); sr = w.sample_rate
        a = w.samples.astype(np.float32)
        # trim leading/trailing near-silence
        nz = np.where(np.abs(a) > 0.02*np.abs(a).max())[0]
        a = a[max(0, nz[0]-int(.03*sr)): nz[-1]+int(.06*sr)]
        segs.append([round(t, 3), round(t+len(a)/sr, 3), h])
        chunks.append(a); t += len(a)/sr
        if i < len(ip)-1:
            chunks.append(np.zeros(int(sr*GAP), np.float32)); t += GAP
    a = np.concatenate(chunks); a = a/np.abs(a).max()*0.89
    sf.write(f'{name}.wav', a, sr)
    out[name] = {"dur": round(len(a)/sr, 3), "segs": segs, "sr": sr}
json.dump(out, open('voice.json', 'w'), ensure_ascii=False, indent=1)
print({k: v["dur"] for k, v in out.items()})
