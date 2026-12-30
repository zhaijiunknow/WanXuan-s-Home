"""Original Foley for 喵宇宙. Offline rebuild: python Tools/miao-sfx.py (numpy, scipy)."""
from pathlib import Path
import numpy as np
from scipy import signal
from scipy.io import wavfile

OUT = Path(__file__).resolve().parents[1] / 'Assets/Resources/MiaoSfx'
OUT.mkdir(exist_ok=True)
SR = 32000
rng = np.random.default_rng(6724)
sin, exp, pi, rand = np.sin, np.exp, np.pi, rng.uniform


def time(seconds):
    return np.arange(round(seconds * SR)) / SR


def noise(t, lo, hi):
    sos = signal.butter(2, [lo, hi], btype='bandpass', fs=SR, output='sos')
    x = signal.sosfilt(sos, rng.normal(size=len(t)))
    return x / np.std(x)


def decay(t, duration, attack=.001):
    return (1 - exp(-t / attack)) * exp(-t / duration)


def resonances(t, modes):
    return sum(amp * sin(2*pi*f*t) * decay(t, tau) for f, tau, amp in modes)


def add(track, at, x):
    i = round(at * SR)
    track[i:i+len(x)] += x[:len(track)-i]


def save(name, x, peak, loop=False):
    if not loop:
        x = x.copy()
        x[:8] = (x[:8].T * np.linspace(0, 1, 8)).T
        x[-400:] = (x[-400:].T * np.linspace(1, 0, 400)).T
    x *= peak / np.max(np.abs(x))
    wavfile.write(OUT / (name + '.wav'), SR, np.rint(x * 32767).astype('<i2'))
    print('%-10s %5.2fs %5.1f dB RMS' % (name, len(x)/SR, 10*np.log10(np.mean(x*x))))


# Door panel modes, knuckle contact, and two quiet reflections in the entrance.
for i, f in enumerate([1, .962, 1.035]):
    t = time(.42)
    k = resonances(t*f, [(111,.085,.45),(186,.046,1),(316,.036,.56),(529,.024,.34),(954,.011,.32)])
    k += .54*noise(t,470,2900)*decay(t,.006,.0002) + .14*noise(t,85,320)*decay(t,.068)
    add(k,.024,.19*k.copy()); add(k,.053,.12*k.copy())
    save('knock'+str(i), k, [.42,.36,.46][i])
    if i == 0:
        x = np.zeros_like(time(.86))
        for at, a in [(0,.82),(.145,.7),(.31,1)]:
            add(x,at,a*k)
        save('pound',x,.39)

# Soft heel strike followed by the fabric dragging forward on the floor.
for name, f in [('left',1), ('right',.925)]:
    t = time(.32)
    x = .42*noise(t,55,185)*decay(t,.046,.004) + .67*sin(2*pi*f*(128*t-160*t*t))*decay(t,.04)
    x += .12*noise(t,260,980)*decay(t,.038) + .046*noise(t,850,3600)*exp(-((t-.083)/.038)**2)
    save(name,x,.22)
    if name == 'left':
        run = np.zeros_like(time(1.0))
        for i in range(5):
            add(run,.161*i,x*(.4+i*.13))
        save('dash',run,.31)

# Spring catch, scanner behind a door, and a small appliance chirp.
t = time(.21)
x = resonances(t,[(382,.031,.7),(670,.023,.64),(1643,.018,.58),(3185,.017,.41)]) + .53*noise(t,750,6200)*decay(t,.006)
add(x,.052,x.copy()[::2]*1.2); save('snap',x,.35)
t = time(.082)
bip = (sin(2*pi*1590*t) + .15*sin(2*pi*3180*t)) * np.sin(pi*t/.082)**1.7
save('beep',bip,.106)
x = np.zeros_like(time(.68))
for at, gain in [(0,.68),(.238,.82),(.415,1)]:
    add(x,at,bip*gain); add(x,at+.037,bip*gain*.13)
save('scan',x,.088)

# Two tiny, non-pitched fur flicks with opposite stereo placement.
t = time(.145)
ears = np.zeros((len(time(.41)),2))
for at, speed, pan in [(0,1,.33),(.174,1.17,.7)]:
    x = .18*noise(t,850,4700)*decay(t,.022,.007) + .52*sin(2*pi*speed*(420*t+4200*t*t))*decay(t,.016,.006)
    add(ears,at,x[:,None]*np.sqrt([1-pan,pan]))
save('ears',ears,.145)
t = time(.23)
x = resonances(t,[(194,.045,.83),(356,.031,.38)]) + .35*noise(t,200,940)*decay(t,.014)
save('tap',x,.27)

# Paper creases and graphite strokes: uneven pressure, dry high-frequency grain.
t = time(.49)
x = noise(t,480,4400)*(.7*exp(-((t-.079)/.039)**2)+exp(-((t-.197)/.063)**2))
x += noise(t,140,760)*.74*exp(-((t-.126)/.063)**2)
save('paper',x,.26)
for name, spans in [('pencil',[(0,.098),(.13,.077),(.24,.14),(.44,.078),(.53,.14),(.73,.11)]),('strike',[(0,.26)])]:
    x = np.zeros_like(time(spans[-1][0]+spans[-1][1]+.05))
    for at,d in spans:
        t = time(d)
        grain = noise(t,1450,6700) + .82*noise(t,620,1440) + .57*noise(t,2500,2950)
        add(x,at,grain * np.sin(pi*t/d)**.68 * (1+.32*noise(t,22,85))*rand(.6,1))
    save(name,x,.235)

t = time(1.34)
x = noise(t,2400,10800)*decay(t,.43,.046)
for i in range(100):
    u=time(.018); at=rand(0,1.28)
    add(x,at,rand(.1,2.4)*noise(u,1100,7300)*decay(u,.003,.00015)*exp(-at/.6))
save('sizzle',x,.245)
t=time(.68)
x=resonances(t,[(1120,.088,1),(2388,.069,.55),(4456,.046,.2)])
add(x,.097,x.copy()*.6);save('cup',x,.16)

# Rain on glass. Crossfade the spare half-second into the loop boundary, not to silence.
t = time(12.5)
bed = .68*noise(t,210,1370) + .32*noise(t,1200,5800) + .54*noise(t,74,390)
rain = np.zeros((len(t),2))
for c in range(2):
    rain[:,c] = bed + .49*noise(t,680,4400)
u = time(.098)
for i in range(2100):
    at, pan = rand(0,12.4), rand(.04,.96)
    drop = (sin(2*pi*rand(440,2700)*u)+.42*noise(u,680,5500))*decay(u,rand(.004,.016),.0005)
    add(rain,at,drop[:,None]*np.sqrt([pan,1-pan])*rand(.45,5.4))
n=SR//2
angle = np.linspace(0,pi/2,n)[:,None]
rain[-n:] = rain[-n:]*np.cos(angle) + rain[:n]*sin(angle)
save('rain',rain[n:],.098,loop=True)
t=time(3.9)
x = np.zeros_like(t)
for at, a in [(.04,.8),(.29,1),(.6,.67),(.91,.42),(1.48,.33),(1.92,.25)]:
    u=time(1.95)
    add(x,at,a*(noise(u,37,126)+.38*noise(u,121,335)+.14*noise(u,335,1490)*exp(-u*12))*decay(u,.34,.036))
save('thunder',x,.38)

# A single glittering glass resonance and a shower of small fragments, not a tune.
t=time(1.68)
x=resonances(t,[(1221,.28,.51),(1227,.31,.4),(2068,.24,.33),(3412,.19,.23),(5481,.13,.13)])
x *= 1-exp(-t/.044)
x += noise(t,2100,7400)*.048*decay(t,.21,.08)
save('star',x,.136)
t=time(1.7)
x = .54*noise(t,160,2200)*decay(t,.22,.09)
u = time(.28)
for i in range(76):
    at = rand(0,1.4)**1.06
    f=rand(1200,4500)
    add(x,at,rand(.12,.72)*exp(-at*1.75)*resonances(u,[(f,.059,1),(f*1.89,.018,.33)]))
save('scatter',x,.19)
x += (noise(t,80,480)+.35*noise(t,1090,8100))*decay(t,.094,.002)
x += resonances(t,[(83,.17,1.26),(189,.122,.8),(480,.057,.63)])
save('rift',x,.44)
t=time(1.26)
x=(.68*noise(t,95,400)+.32*noise(t,550,2800))*exp(-((t-.45)/.215)**2)
x += sin(2*pi*(131*t-33*t*t))*exp(-((t-.51)/.215)**2)
save('hush',x,.205)
