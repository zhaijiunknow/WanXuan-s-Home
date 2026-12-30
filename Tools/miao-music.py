"""喵宇宙 / original instrumental score. Run offline with numpy, scipy, soundfile (Vorbis).
The score uses quarter-note beats and semitones above D4. Tails and room reflections
wrap onto the next pass of each loop. No soundfont or recorded samples required.
"""
from pathlib import Path
from functools import lru_cache
import numpy as np
from scipy import signal
import soundfile as sf

OUT = Path(__file__).resolve().parents[1] / 'Assets/Resources/MiaoMusic'
SR = 32000
TAU = np.pi * 2


@lru_cache(maxsize=192)
def voice(kind, pitch):
    rng = np.random.default_rng(731 * (pitch+100) + ord(kind[0]))
    f = 440 * 2**((pitch-7)/12)
    t = np.arange(int(SR * dict(felt=5, pad=8, box=4, bass=2.8, pluck=1.8, wood=1.2)[kind])) / SR
    phase = TAU*f*t
    x = np.zeros_like(t)
    if kind == 'pad':
        # Slow, independently bowed layers; no phase-locked block chord attacks.
        for h, amp in enumerate([1,.41,.26,.11,.075,.052,.024], 1):
            for detune in [-.0023,.0001,.0021]:
                vib = np.sin(TAU*rng.uniform(3.7,5.1)*t+rng.uniform(0,TAU))
                x += amp*np.sin(phase*h*(1+detune) + .04*h*vib + rng.uniform(0,TAU))
        x *= (1-np.exp(-t/.38)) * (.87+.13*np.cos(TAU*.37*t)) / 2.5
    else:
        # Frequency ratios, first-contact colour and partial decay, by instrument.
        partials = {
            'felt': [(1,1,1.34),(2,.44,.85),(3,.23,.62),(4,.115,.36),(5,.07,.24),(6,.053,.13),(8,.035,.085)],
            'box': [(1,1,.94),(2.004,.10,.39),(3.917,.26,.17),(6.82,.053,.085)],
            'bass': [(1,1,.63),(2,.54,.39),(3,.28,.29),(4,.11,.19),(6,.06,.085)],
            'pluck': [(1,1,.24),(2,.63,.145),(3,.32,.124),(4,.27,.08),(5,.18,.064),(7,.1,.047)],
            'wood': [(1,.85,.21),(3.98,.25,.087),(9.2,.09,.034)]
        }[kind]
        for ratio, amp, decay in partials:
            if ratio*f > SR*.44: continue
            a = phase*ratio*np.sqrt(1+.000075*ratio**2)
            wave = np.sin(a)
            if kind == 'felt':
                wave = .61*wave + .39*np.sin(a*1.00125)
            x += amp*wave*np.exp(-t/decay*(f/300)**.24)
        contact = signal.sosfilt(signal.butter(2, min(4800,f*4),fs=SR,output='sos'), rng.normal(size=len(t)))
        x += contact*np.exp(-t/.014) * (.24 if kind in ('pluck','wood') else .085)
        x *= 1-np.exp(-t/(.005 if kind == 'felt' else .0018))
    return x.astype('f')


# Open bass, then a playable four-note right-hand voicing. Root is D.
chords = {
    'D':  (-24,-5,0,4,14), 'D9': (-24,-3,2,4,9), 'F#':(-20,-5,0,4,9),
    'G':  (-19,-3,2,4,9), 'G6':(-19,-7,0,2,9), 'A':(-17,-5,-1,4,7),
    'As': (-17,-5,0,2,7), 'Bm':(-15,-8,0,4,9), 'B':(-15,-8,1,4,7),
    'Em': (-22,-3,2,5,9), 'F#m':(-20,-3,4,7,11), 'C':(-14,-7,0,2,5),
    'Gm': (-19,-4,0,2,7), 'Bb':(-16,-4,0,5,7), 'E':(-22,-3,2,6,11),
    'Am': (-17,-5,-2,2,7), 'Ds':(-24,-5,0,2,7), 'D7':(-24,-5,-2,4,9),
}
# Each bar has eight positions. A dot leaves space; note lengths follow the gaps.
# The little upward reach, held third and delayed response return in several guises.
call = ['. 4 9 . 4 . . 2','4 . . 0 . . 2 .','0 . 4 . 9 . 11 .','7 . . . . 4 2 .',
        '. 2 5 . 9 . 14 .','12 . . 11 9 . . 4','5 . . 2 . 4 0 .','2 . . . . . . .']
answer = ['. . 9 11 14 . . 9','16 . . 14 11 . 9 .','7 . 4 . . 2 4 .','9 . . . 4 . . .',
          '2 . . 5 9 . 11 .','9 . . 4 7 . 4 .','2 . 4 . 5 . 2 .','0 . . . . . . .']
cat = ['. . 4 9 . 4 . 2','4 . . . 0 . 2 .','. 4 . 7 11 . 7 .','4 . . . . . . .',
       '2 . 5 . . 9 5 .','. 11 . 9 7 . . 4','5 . 4 . 2 . . -1','0 . . . . . . .']
quiet = ['. . . 9 5 . . .','. . 4 . . . . 0','0 . . . . 4 . .','. . . . . . . .',
         '. . 2 . 5 . . .','4 . . . . . . .','. . . 2 0 . . .','. . . . . . . .']
night = ['. . . . 9 . 12 .','14 . . . . . . .','. . . 9 7 . . 4','. . . . . . . .',
         '. . 5 . . . 2 .','4 . . . . . . .','. 0 2 . 5 . . .','4 . . . . . . .']
crack = ['9 . . 7 . . 4 .','2 . . . . . . .','. . 4 . 7 . 11 .','9 . . . . . . .',
         '5 . . 9 . . 14 .','12 . . . 9 . . .','7 . . 4 . . 2 .','-1 . . . . . . .']


class Loop:
    def __init__(self, name, tempo, progression, level):
        self.name, self.level = name, level
        self.rng = np.random.default_rng(247 + sum(map(ord,name)))
        self.bars = progression.split()
        self.length = round(len(self.bars)*4*60/tempo*SR)
        self.beat = self.length / len(self.bars) / 4
        self.mix = np.zeros((self.length,2),dtype='f')

    def note(self, at, key, dur, amp, kind='felt', pan=0):
        human = self.name != 'porcelain'
        start = round(at*self.beat + (self.rng.uniform(-.014,.014)*SR if human else 0)) % self.length
        x = voice(kind,key)
        release = {'pad':1.42,'box':.85,'felt':.27}.get(kind,.085)
        hold = int(dur*self.beat)
        v = x[:hold+int(release*SR)].copy()
        if len(v)>hold:
            v[hold:] *= np.linspace(1,0,len(v)-hold,dtype='f')**2
        if human: amp *= self.rng.uniform(.91,1.06)
        pan = np.clip(pan+key*.008,-.76,.76)
        a = (v[:,None]*(amp*np.sqrt([1-pan,1+pan]))).astype('f')
        first = min(len(v),self.length-start)
        self.mix[start:start+first] += a[:first]
        if first<len(v): self.mix[:len(v)-first] += a[first:]

    def tune(self, start, phrase, kind='felt', amp=.65, shift=0):
        for b, bar in enumerate(phrase):
            notes = [(j,int(k)) for j,k in enumerate(bar.split()) if k!='.']
            for n,(j,key) in enumerate(notes):
                gap = notes[n+1][0]-j if n+1<len(notes) else 8-j
                at = (start+b)*4+j*.5
                if self.name == 'campaign' and j%2: at += .07
                self.note(at, key+shift, gap*.49, amp*(.83 if j%2 else 1), kind, .07)

    def arrange(self):
        for i,c in enumerate(self.bars):
            root,lo,mid,hi,top = chords[c]
            bar = 4*i
            mood = self.name
            lift = .87+.14*np.sin(np.pi*(i%8)/7)
            if mood in ('drift','breach','home','promise','window','porcelain'):
                vol = {'drift':.26,'breach':.17,'home':.136,'promise':.082,'window':.069,'porcelain':.105}[mood]
                for j,k in enumerate((root,lo,mid,hi)):
                    self.note(bar-.18+j*.06,k,3.85,vol*lift,'pad',(-.14,.36,-.44,.19)[j])
            if mood == 'campaign':
                self.note(bar,root,.77,.64,'bass',-.1)
                self.note(bar+2,root+7,.6,.47,'bass',-.1)
                for j in ([1,2.57,3.57] if i%4==2 else [1,3]):
                    for k in [lo,mid,hi]: self.note(bar+j,k,.33,.19,'pluck',-.32)
                if i%4==3:
                    for j,k in enumerate((top,hi,mid)): self.note(bar+2+j*.53,k,.45,.38,'wood',.44)
            elif mood == 'midnight':
                self.note(bar,root,1.6,.62,'bass')
                for j,k in enumerate([lo,mid,hi,lo] if i%2==0 else [mid,hi]):
                    self.note(bar+.55+j*.95,k,.5,.24,'wood',-.4)
                if i%4==1: self.note(bar+2.5,root+7,.35,.37,'pluck',.4)
            elif mood in ('promise','home','window'):
                self.note(bar,root,3.5,.59 if mood!='window' else .46)
                if mood=='home':
                    keys = (root+7,lo,mid,hi,mid,top,hi) if i%2==0 else (lo,mid,hi,top,hi,mid,lo)
                elif mood=='promise': keys = (lo,mid,None,hi,None,top if i%2 else mid,None)
                else: keys = (None,lo,None,None,mid,None,hi if i%3==0 else None)
                for j,k in enumerate(keys):
                    if k is not None: self.note(bar+.5+j*.5,k,1.47,.255*lift,'felt',-.32)
                if mood=='home' and i%4 in (1,3): self.note(bar+2,top+12,1.7,.145,'box',.47)
            elif mood=='breach':
                for j,k in enumerate([root,lo,mid,lo,root+7,mid,hi,lo]):
                    self.note(bar+j*.5,k,.58 if j%3==0 else .35,.49 if j in (0,3,6) else .29,'felt',-.22)
                for j in (0,1.5,3): self.note(bar+j,root,.66,.42,'bass')
            elif mood=='drift':
                if i%2==0: self.note(bar+1,mid+12,2.66,.28,'box',-.53)
                self.note(bar+2.64,hi,2.3,.27,'felt',.47)
            elif mood=='porcelain':
                for j,k in enumerate([root+12,mid,hi,mid]):
                    self.note(bar+j,k,.64,.29,'box',-.24)

    def render(self):
        self.arrange()
        # A short stereo room with diffuse, dark tails. Fold the tail back to time zero.
        for ch in range(2):
            t = np.arange(SR*3)/SR
            ir = self.rng.normal(size=len(t))*np.exp(-t/(.76 if self.name in ('window','drift') else .46))
            ir[t<.023] = 0
            ir = signal.sosfilt(signal.butter(2,4100,fs=SR,output='sos'),ir)
            ir *= (.38 if self.name in ('window','drift') else .235)/np.linalg.norm(ir)
            tail = signal.fftconvolve(self.mix[:,ch],ir.astype('f'))
            self.mix[:,ch] += tail[:self.length]
            self.mix[:len(ir)-1,ch] += tail[self.length:]
        self.mix *= 10**(self.level/20)/np.sqrt(np.mean(self.mix**2))
        peak = np.max(abs(self.mix))
        assert peak<.7
        # Small blocks avoid a large native stack allocation on Windows.
        with sf.SoundFile(OUT/(self.name+'.ogg'),'w',SR,2,subtype='VORBIS') as out:
            for i in range(0,self.length,4096): out.write(self.mix[i:i+4096])
        print(self.name,round(self.length/SR,1),'s',self.level,'dB RMS, peak',round(peak,3),flush=True)


def compose():
    OUT.mkdir(exist_ok=True,parents=True)
    p = Loop('midnight',81,'Bm G6 Em As Bm Em C A Bm G D F#m Em Gm As A Bm G6 Em F#m G Em As A',-34)
    p.tune(0,night,'felt',.49); p.tune(8,quiet,'pluck',.42); p.tune(16,night,'wood',.55); p.render()
    p = Loop('campaign',111,'D G6 A F# Em A As D D G A Bm G Em As D G F# Em Bm G Gm D A D G6 A F# Em A As D',-32)
    p.tune(0,cat,'wood',.8); p.tune(8,call,'felt',.53); p.tune(16,answer,'pluck',.63); p.tune(24,cat,'felt',.54); p.render()
    p = Loop('promise',79,'D G6 Bm A Em F# G As G D9 F#m Bm Em A G D D G6 Bm A Em F# G As',-32.8)
    p.tune(0,call); p.tune(8,answer,'felt',.6); p.tune(16,quiet,'box',.32); p.render()
    p = Loop('window',59,'Bm G Bm As Em F# G6 As G F# Bm A Em D9 G6 As',-35.5)
    p.tune(0,quiet,'felt',.65); p.tune(8,call,'felt',.52); p.render()
    p = Loop('drift',62,'G6 Gm D9 Bm Bb C As A G Gm F# F#m Bb C D9 Ds',-35)
    p.tune(0,night,'box',.20); p.tune(8,quiet,'felt',.29); p.render()
    p = Loop('breach',96,'Bm G A F#m Em Bm As A Bm G6 Em F#m G Em As A Bm G A F#m Em Gm As A',-31.6)
    p.tune(0,crack); p.tune(8,night,'felt',.52); p.tune(16,crack,'felt',.73); p.render()
    p = Loop('home',83,'G F# Bm A Em F# G As D G6 F#m Bm Em A G D G F# Bm A Em A G D',-31.5)
    p.tune(0,call,'felt',.77); p.tune(8,answer,'felt',.69); p.tune(16,answer,'felt',.76); p.tune(16,quiet,'box',.16,12); p.render()
    p = Loop('porcelain',72,'D G6 A F# Em A As D D Gm Am F# Bb Gm As A',-35)
    p.tune(0,cat,'box',.39,12); p.tune(8,quiet,'box',.36,12); p.render()


if __name__ == '__main__':
    compose()
