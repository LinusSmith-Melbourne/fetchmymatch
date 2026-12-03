"""Upbeat synth bed for a promo: python3 music.py out.wav seconds variant"""
import sys, wave, numpy as np
out, dur, var = sys.argv[1], float(sys.argv[2]), int(sys.argv[3])
SR = 44100
rng = np.random.default_rng(var)
bpm = [118, 124, 112, 120, 116, 108, 104, 128, 132, 114][(var - 1) % 10]
root = [60, 62, 57, 64, 65, 59, 55, 67, 60, 62][(var - 1) % 10]  # MIDI note
prog = [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]]  # I V vi IV
if var % 2 == 0: prog = [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]]  # I vi IV V
n = int(SR * dur); mix = np.zeros(n)
beat = 60 / bpm
hz = lambda m: 440 * 2 ** ((m - 69) / 12)
def add(sig, start):
    i = int(start * SR)
    if i >= n: return
    sig = sig[: n - i]; mix[i:i + len(sig)] += sig
def pluck(m, length, vol):
    t = np.arange(int(length * SR)) / SR; f = hz(m)
    s = np.sin(2*np.pi*f*t) + .35*np.sin(4*np.pi*f*t) + .12*np.sin(6*np.pi*f*t)
    return vol * s * np.exp(-t * 7) * np.minimum(1, t * 400)
def bass(m, length, vol):
    t = np.arange(int(length * SR)) / SR; f = hz(m - 24)
    s = np.tanh(2.2*np.sin(2*np.pi*f*t))
    return vol * s * np.exp(-t * 3) * np.minimum(1, t * 300)
def kick():
    t = np.arange(int(.3 * SR)) / SR
    return .9 * np.sin(2*np.pi*(50 + 90*np.exp(-t*30))*t) * np.exp(-t*12)
def clap():
    t = np.arange(int(.2 * SR)) / SR
    return .35 * rng.standard_normal(len(t)) * np.exp(-t*25)
def hat():
    t = np.arange(int(.05 * SR)) / SR
    s = rng.standard_normal(len(t)); s = np.diff(s, prepend=0)
    return .08 * s * np.exp(-t*80)
pattern = [0, 1, 2, 1, 2, 1, 0, 2] if var % 3 else [0, 2, 1, 2, 0, 2, 1, 2]
bars = int(dur / (4 * beat)) + 1
for b in range(bars):
    chord = prog[b % 4]; t0 = b * 4 * beat
    for s in range(8):  # eighth-note arpeggio
        note = root + chord[pattern[s]] + (12 if s in (3, 7) else 0)
        add(pluck(note, beat, .22), t0 + s * beat / 2)
    for q in range(4):
        add(bass(root + chord[0], beat * .9, .28), t0 + q * beat)
        add(kick(), t0 + q * beat) if q in (0, 2) or var % 2 else None
        if q in (1, 3): add(clap(), t0 + q * beat)
        add(hat(), t0 + q * beat + beat / 2)
    for i, iv in enumerate(chord):  # soft pad
        t = np.arange(int(4 * beat * SR)) / SR
        add(.05 * np.sin(2*np.pi*hz(root + iv)*t) * np.minimum(1, t*4) * np.minimum(1, (4*beat - t)*4), t0)
fade = int(1.2 * SR); mix[-fade:] *= np.linspace(1, 0, fade); mix[:2000] *= np.linspace(0, 1, 2000)
mix = mix / np.max(np.abs(mix)) * .85
st = np.stack([mix, mix], 1)
with wave.open(out, 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((st * 32767).astype(np.int16).tobytes())
