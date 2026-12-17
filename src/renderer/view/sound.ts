export interface Waveform {
  duration: number;
  channels: number;
  /** Loudest point of each slice, from 0 to 1. */
  peaks: Float32Array;
}

const DECODE_RATE = 22050;

/** Decodes a sound and reduces it to as many peaks as there are bars to draw. */
export async function readWaveform(url: string, slices: number, signal?: AbortSignal): Promise<Waveform> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('The file could not be read');
  const data = await response.arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, DECODE_RATE).decodeAudioData(data).catch(() => {
    throw new Error('This sound uses an encoding that can’t be played here');
  });
  const peaks = new Float32Array(slices);
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    const step = samples.length / slices;
    for (let i = 0; i < slices; i++) {
      const end = Math.min(samples.length, Math.max(Math.floor((i + 1) * step), Math.floor(i * step) + 1));
      let peak = peaks[i];
      for (let j = Math.floor(i * step); j < end; j++) peak = Math.max(peak, Math.abs(samples[j]));
      peaks[i] = peak;
    }
  }
  return { duration: audio.duration, channels: audio.numberOfChannels, peaks };
}

/** Draws peaks as bars. Quiet sounds are scaled up a little so their shape stays readable. */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  peaks: Float32Array,
  box: { x: number; y: number; width: number; height: number },
  colorAt: (fraction: number) => string,
): void {
  const loudest = peaks.reduce((a, b) => Math.max(a, b), 0);
  const gain = loudest > 0 ? Math.min(4, 1 / loudest) : 1;
  const pitch = box.width / peaks.length;
  const width = Math.max(1, pitch * 0.62);
  peaks.forEach((peak, i) => {
    const height = Math.max(width, Math.min(1, peak * gain) * box.height);
    ctx.fillStyle = colorAt((i + 0.5) / peaks.length);
    ctx.beginPath();
    ctx.roundRect(box.x + i * pitch + (pitch - width) / 2, box.y + (box.height - height) / 2, width, height, width / 2);
    ctx.fill();
  });
}

export function clock(seconds: number, precise = false): string {
  // Round before splitting, so 59.96 becomes 1:00.0 and not 0:60.0.
  const rounded = precise ? Math.round(seconds * 10) / 10 : Math.round(seconds);
  const whole = Math.floor(rounded + 1e-6);
  const text = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  return precise ? `${text}.${Math.round((rounded - whole) * 10)}` : text;
}
