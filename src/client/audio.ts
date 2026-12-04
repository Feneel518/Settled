// All sound is synthesised in the browser, so there are no audio files to ship.
let context: AudioContext | null = null;
let master: GainNode | null = null;
let musicGain: GainNode | null = null;
let musicTimer: ReturnType<typeof setInterval> | null = null;
let drones: OscillatorNode[] = [];
const settings = { effects: true, music: false };

function audio(): AudioContext | null {
  if (!context) {
    try {
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0.55;
      master.connect(context.destination);
    } catch {
      return null;
    }
  }
  if (context.state === 'suspended') void context.resume();
  return context;
}

function tone(freq: number, at: number, length: number, volume: number, type: OscillatorType = 'sine', slide = 1, out: AudioNode | null = master): void {
  const c = context!;
  const osc = c.createOscillator();
  const gain = c.createGain();
  const start = c.currentTime + at;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slide !== 1) osc.frequency.exponentialRampToValueAtTime(freq * slide, start + length);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain).connect(out!);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

function noise(at: number, length: number, volume: number, freq: number): void {
  const c = context!;
  const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * length), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
  const source = c.createBufferSource();
  source.buffer = buffer;
  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 1.1;
  const gain = c.createGain();
  gain.gain.value = volume;
  source.connect(filter).connect(gain).connect(master!);
  source.start(c.currentTime + at);
}

const SOUNDS = {
  click: () => tone(620, 0, 0.06, 0.12, 'triangle'),
  dice: () => {
    for (let i = 0; i < 9; i++) noise(i * 0.065 + Math.random() * 0.03, 0.05, 0.5 - i * 0.03, 1400 + Math.random() * 1600);
    tone(190, 0.62, 0.12, 0.2, 'triangle', 0.6);
  },
  build: () => {
    tone(120, 0, 0.22, 0.5, 'sine', 0.55);
    noise(0, 0.09, 0.5, 500);
    tone(784, 0.1, 0.28, 0.12, 'triangle');
    tone(1175, 0.17, 0.3, 0.09, 'triangle');
  },
  coin: () => {
    tone(1319, 0, 0.14, 0.14, 'sine');
    tone(1760, 0.075, 0.22, 0.12, 'sine');
  },
  card: () => {
    noise(0, 0.18, 0.35, 2600);
    tone(523, 0.07, 0.2, 0.1, 'triangle', 1.5);
  },
  bandit: () => {
    for (const [at, f] of [[0, 90], [0.17, 90], [0.34, 68]] as const) {
      tone(f, at, 0.24, 0.6, 'sine', 0.6);
      noise(at, 0.07, 0.35, 220);
    }
  },
  turn: () => {
    tone(587, 0, 0.5, 0.16, 'sine');
    tone(880, 0.09, 0.6, 0.12, 'sine');
  },
  trade: () => {
    tone(660, 0, 0.16, 0.13, 'triangle');
    tone(990, 0.1, 0.2, 0.12, 'triangle');
  },
  error: () => tone(180, 0, 0.18, 0.16, 'square', 0.8),
  win: () => {
    [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.14, 0.45, 0.2, 'triangle'));
  },
};

export type Sound = keyof typeof SOUNDS;

export function play(name: Sound): void {
  if (settings.effects && audio()) SOUNDS[name]();
}

/** A soft drone with wandering notes from a bright major scale. */
function startMusic(): void {
  const c = audio();
  if (!c || musicGain) return;
  musicGain = c.createGain();
  musicGain.gain.value = 0.5;
  musicGain.connect(master!);
  drones = [146.83, 220, 293.66].map((f, i) => {
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = i === 0 ? 'triangle' : 'sine';
    osc.frequency.value = f * (1 + i * 0.0015);
    gain.gain.value = 0.045 / (i + 1);
    osc.connect(gain).connect(musicGain!);
    osc.start();
    return osc;
  });
  const scale = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25];
  let step = 3;
  musicTimer = setInterval(() => {
    if (Math.random() < 0.3 || context?.state !== 'running') return;
    step = Math.max(0, Math.min(scale.length - 1, step + Math.floor(Math.random() * 5) - 2));
    tone(scale[step]!, 0, 1.4, 0.075, 'sine', Math.random() < 0.2 ? 1.06 : 1, musicGain);
  }, 760);
}

function stopMusic(): void {
  if (musicTimer) clearInterval(musicTimer);
  for (const d of drones) d.stop();
  drones = [];
  musicGain?.disconnect();
  musicGain = null;
  musicTimer = null;
}

export function configureAudio(effects: boolean, music: boolean, userGesture: boolean): void {
  settings.effects = effects;
  settings.music = music;
  if (!music) stopMusic();
  else if (userGesture || context) startMusic();
}

/** Browsers only allow sound after the first tap or key press. */
export function unlockAudio(): void {
  if (settings.effects || settings.music) audio();
  if (settings.music) startMusic();
}
