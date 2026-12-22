import assert from 'node:assert/strict';
import test from 'node:test';
import { placesFor, readImport, readMaterial } from '../src/renderer/view/godot.ts';

test('finds the material files a Godot import names', () => {
  const text = `[remap]

importer="scene"

[params]

_subresources={
"materials": {
"Wall Kit": {
"use_external/enabled": true,
"use_external/fallback_path": "res://wall_kit/Wall Kit.tres",
"use_external/path": "uid://bwa11k1tmater"
},
"Old": {
"use_external/enabled": true,
"use_external/path": "res://old.tres"
},
"Off": {
"use_external/enabled": false,
"use_external/path": "res://off.tres"
}
}
}
`;
  assert.deepEqual([...readImport(text)], [['Wall Kit', 'res://wall_kit/Wall Kit.tres'], ['Old', 'res://old.tres']]);
  assert.equal(readImport('[params]\n\n_subresources={}\n').size, 0);
});

test('reads a Godot material, and leaves shaders alone', () => {
  const text = `[gd_resource type="StandardMaterial3D" load_steps=2 format=3 uid="uid://bwa11k1tmater"]

[ext_resource type="Texture2D" uid="uid://cwa11k1ttextu" path="res://wall_kit/Wall Kit.png" id="1_abc"]
[ext_resource type="Texture2D" path="Dirt.png" id="2"]

[resource]
resource_name = "Wall Kit"
albedo_texture = ExtResource("1_abc")
roughness = 0.79
`;
  const material = readMaterial(text)!;
  assert.deepEqual([...material.images], [['1_abc', 'res://wall_kit/Wall Kit.png'], ['2', 'Dirt.png']]);
  assert.equal(material.props.get('albedo_texture'), 'ExtResource("1_abc")');
  assert.equal(material.props.get('roughness'), '0.79');
  assert.equal(readMaterial('[gd_resource type="ShaderMaterial" format=3]\n\n[resource]\n'), null);
});

test('looks for a res:// path from the nearest folder up, then next to the model', () => {
  assert.deepEqual(placesFor('res://kit/Wall.tres', '/lib/Godot/kit/Wall.glb').map((p) => p.path), [
    '/lib/Godot/kit/kit/Wall.tres', '/lib/Godot/kit/Wall.tres', '/lib/kit/Wall.tres', '/lib/Godot/kit/Wall.tres',
  ]);
});
