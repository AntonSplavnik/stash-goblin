import assert from 'node:assert/strict';
import test from 'node:test';
import { Frames, Scroll } from '../src/renderer/view/frames.ts';

type See = (now: number, frame: { mediaTime: number }) => void;

/** A video whose frames start at these times. Like a browser, it only reports a frame when the picture changes. */
function fake(starts: number[], duration: number) {
  let see: See = () => {};
  let seeked = () => {};
  let time = 0;
  let shown = 0;
  let seeks = 0;
  const video = {
    duration, seeking: false,
    requestVideoFrameCallback: (run: See) => (see = run),
    addEventListener: (_type: string, run: () => void) => (seeked = run),
    get currentTime() { return time; },
    set currentTime(to: number) {
      time = to;
      seeks++;
      setTimeout(() => {
        seeked();
        const now = starts.findLastIndex((s) => s <= time + 1e-9);
        if (now !== shown) see(0, { mediaTime: starts[(shown = now)] });
      });
    },
  };
  const frames = new Frames(video as unknown as HTMLVideoElement);
  const rest = async () => { while ((frames as unknown as { busy: boolean }).busy) await new Promise((r) => setTimeout(r, 5)); };
  return { frames, rest, frame: () => shown, seeks: () => seeks };
}
const even = (fps: number, count: number) => Array.from({ length: count }, (_, i) => i / fps);

for (const fps of [23.976, 30, 60]) {
  test(`steps one frame at a time at ${fps} frames a second, both ways`, async () => {
    const v = fake(even(fps, 20), 20 / fps);
    for (const wanted of [1, 2, 3, 4]) { v.frames.step(1); await v.rest(); assert.equal(v.frame(), wanted); }
    for (const wanted of [3, 2, 1, 0, 0]) { v.frames.step(-1); await v.rest(); assert.equal(v.frame(), wanted); }
  });
}

test('steps through frames of different lengths', async () => {
  const v = fake([0, 0.033, 0.066, 0.2, 0.233, 0.4], 0.5);
  for (const wanted of [1, 2, 3, 4, 5, 5]) { v.frames.step(1); await v.rest(); assert.equal(v.frame(), wanted); }
  for (const wanted of [4, 3, 2, 1, 0]) { v.frames.step(-1); await v.rest(); assert.equal(v.frame(), wanted); }
});

test('fast scrolling adds up, without seeking for every frame', async () => {
  const v = fake(even(30, 60), 2);
  v.frames.step(1);
  await v.rest();
  const before = v.seeks();
  for (let i = 0; i < 20; i++) v.frames.step(1);
  await v.rest();
  assert.equal(v.frame(), 21);
  assert.ok(v.seeks() - before < 5);
});

test('scrolling: the first touch and every slow notch move a frame, then distance counts', () => {
  const scroll = new Scroll();
  const at = (timeStamp: number, deltaY: number, deltaX = 0) => scroll.frames({ deltaX, deltaY, timeStamp });
  assert.equal(at(0, 4), 1);
  assert.equal(at(300, 4), 1);
  assert.equal(at(600, -4), -1);
  assert.equal(at(616, -20), 0);
  assert.equal(at(632, -30), -2);
  // Turning round doesn't have to undo what was left.
  assert.equal(at(648, 24), 1);
  assert.equal(at(1000, 2, 9), 1);
  assert.equal(at(1016, 0, -50), -2);
});
