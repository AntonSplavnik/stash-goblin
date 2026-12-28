import assert from 'node:assert/strict';
import test from 'node:test';
import { DataUtils, Vector3 } from 'three';
import { panorama, SETUPS } from '../src/renderer/view/lighting.ts';

const brightness = (c: readonly number[]) => c[0] + c[1] + c[2];

test('the surroundings are brightest where the light with the shadow comes from', () => {
  for (const [name, setup] of Object.entries(SETUPS)) {
    const { key, around } = setup;
    // An overcast sky has no sun in it.
    if (name === 'Overcast') continue;
    const opposite = key.from.clone().negate();
    assert.ok(brightness(around(key.from)) > 10 * brightness(around(opposite)), name);
  }
});

test('the picture of the surroundings has the light where three looks for it', () => {
  const setup = SETUPS['Dark room'];
  const { image } = panorama(setup, 256);
  const { width, height } = image;
  const data = image.data as unknown as Uint16Array;
  // The same sum as equirectUv in three's shaders.
  const at = (d: Vector3) => {
    const column = Math.floor((Math.atan2(d.z, d.x) / (Math.PI * 2) + 0.5) * width);
    const row = Math.floor((Math.asin(d.y) / Math.PI + 0.5) * height);
    return DataUtils.fromHalfFloat(data[(row * width + column) * 4]);
  };
  assert.ok(at(setup.key.from) > 15);
  assert.ok(at(setup.key.from.clone().negate()) < 0.1);
});
