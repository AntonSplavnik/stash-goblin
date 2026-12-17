import assert from 'node:assert/strict';
import test from 'node:test';
import { fixFbxIndentation, indentByBraces } from '../src/renderer/view/fbxtext.ts';

test('moves a misplaced closing brace back into line', () => {
  const broken = 'UV: 0 {\r\n\tUV: *2 {\r\n\t\ta: 1,2\r\n\t\t}\r\n\tUVIndex: *1 {\r\n\t\ta: 0\r\n\t} \r\n}';
  assert.equal(indentByBraces(broken), 'UV: 0 {\n\tUV: *2 {\n\t\ta: 1,2\n\t}\n\tUVIndex: *1 {\n\t\ta: 0\n\t}\n}');
});

test('leaves binary files alone', () => {
  const data = new TextEncoder().encode('Kaydara FBX Binary  \0{\n}').buffer as ArrayBuffer;
  assert.equal(fixFbxIndentation(data), data);
});
