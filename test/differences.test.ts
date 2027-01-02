import assert from 'node:assert/strict';
import test from 'node:test';
import { compareDetails, sizeText } from '../src/renderer/ui/differences.ts';

test('details of two models line up, and the ones that differ are marked', () => {
  const rows = compareDetails([
    [['Format', 'FBX'], ['Triangles', '1,200'], ['Materials', '1'], ['Clips', '3']],
    [['Format', 'GLB'], ['Triangles', '1,200'], ['Materials', '1'], ['Bones', '24']],
  ]);
  assert.deepEqual(rows, [
    { label: 'Format', values: ['FBX', 'GLB'], differs: true },
    { label: 'Triangles', values: ['1,200', '1,200'], differs: false },
    { label: 'Materials', values: ['1', '1'], differs: false },
    { label: 'Bones', values: ['None', '24'], differs: true },
    { label: 'Clips', values: ['3', 'None'], differs: true },
  ]);
});

test('nothing differs from a side that is still empty', () => {
  assert.deepEqual(compareDetails([[['Format', 'FBX']], null]), [{ label: 'Format', values: ['FBX', ''], differs: false }]);
  assert.deepEqual(compareDetails([null, null]), []);
});

test('among several models, one that is different is enough, and empty sides don’t count', () => {
  const rows = compareDetails([[['Format', 'FBX'], ['Materials', '1']], null, [['Format', 'FBX'], ['Materials', '1']], [['Format', 'FBX'], ['Materials', '2']]]);
  assert.deepEqual(rows, [
    { label: 'Format', values: ['FBX', '', 'FBX', 'FBX'], differs: false },
    { label: 'Materials', values: ['1', '', '1', '2'], differs: true },
  ]);
});

test('files of different kinds only differ in what both of them have', () => {
  const rows = compareDetails([
    [['Format', 'GLB'], ['Triangles', '1,200']],
    [['Format', 'PNG'], ['Dimensions', '512 × 512']],
    [['Format', 'PNG'], ['Dimensions', '1024 × 1024']],
  ]);
  assert.deepEqual(rows, [
    { label: 'Format', values: ['GLB', 'PNG', 'PNG'], differs: true },
    { label: 'Dimensions', values: ['–', '512 × 512', '1024 × 1024'], differs: true },
    { label: 'Triangles', values: ['1,200', '–', '–'], differs: false },
  ]);
});

test('sizes are in metres, in centimetres when small, and plain numbers when the file has no unit', () => {
  assert.equal(sizeText({ sides: [1.8, 0.6, 0.404], known: true }), '1.80 × 0.60 × 0.40 m');
  assert.equal(sizeText({ sides: [0.25, 0.1, 0.004], known: true }), '25.0 × 10.0 × 0.40 cm');
  assert.equal(sizeText({ sides: [1234.5, 20.25, 0.5], known: false }), '1,235 × 20.3 × 0.50 units');
});
