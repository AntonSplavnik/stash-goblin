import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Object3D } from 'three';
import { findHumanoid, type Humanoid } from '../src/renderer/view/humanoid.ts';
import { bodyJoints, jointName } from '../src/renderer/view/joints.ts';

/** Builds a skeleton from an indented list of names. Names lose their punctuation, as they do in three. */
function rig(outline: string): Object3D {
  const root = new Object3D();
  const path: Object3D[] = [root];
  for (const line of outline.split('\n').filter((l) => l.trim())) {
    const depth = line.search(/\S/) / 2;
    const bone = new Bone();
    bone.name = line.trim().replace(/[\s.:]/g, '');
    bone.userData.originalName = line.trim();
    path[depth].add(bone);
    path[depth + 1] = bone;
  }
  return root;
}

function summary(body: Humanoid | null) {
  assert.ok(body, 'should be recognised as a body');
  const n = (o: Object3D | null) => (o ? jointName(o) : null);
  const { left } = body.arms;
  return {
    hips: n(body.hips), spine: body.spine.map(n), neck: body.neck.map(n), head: n(body.head),
    arm: [left.clavicle, left.upper, left.lower, left.hand].map(n), fingers: left.fingers.map((f) => f.map(n)),
    leg: [body.legs.left.upper, body.legs.left.lower, body.legs.left.foot, body.legs.left.toe].map(n),
  };
}

const bothSides = (text: string, left: string, right: string) => text + text.replaceAll(left, right);

test('Unreal mannequin, ignoring its helper bones', () => {
  const arm = `
        clavicle_l
          upperarm_l
            upperarm_twist_01_l
            lowerarm_l
              lowerarm_correctiveRoot_l
              hand_l
                wrist_inner_l
                index_metacarpal_l
                  index_01_l
                    index_02_l
                thumb_01_l
                  thumb_02_l
                weapon_l`;
  const leg = `
    thigh_l
      calf_l
        foot_l
          ankle_fwd_l
          ball_l`;
  const outline = `root
  pelvis
    spine_01
      spine_02${bothSides(arm, '_l', '_r')}
        neck_01
          head${bothSides(leg, '_l', '_r')}
  ik_foot_root
    ik_foot_l`;
  assert.deepEqual(summary(findHumanoid(bodyJoints(rig(outline)))), {
    hips: 'pelvis', spine: ['spine_01', 'spine_02'], neck: ['neck_01'], head: 'head',
    arm: ['clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l'],
    fingers: [['index_01_l', 'index_02_l'], ['thumb_01_l', 'thumb_02_l']],
    leg: ['thigh_l', 'calf_l', 'foot_l', 'ball_l'],
  });
});

test('Mixamo', () => {
  const arm = `
      mixamorig:LeftShoulder
        mixamorig:LeftArm
          mixamorig:LeftForeArm
            mixamorig:LeftHand
              mixamorig:LeftHandThumb1
                mixamorig:LeftHandThumb2`;
  const leg = `
  mixamorig:LeftUpLeg
    mixamorig:LeftLeg
      mixamorig:LeftFoot
        mixamorig:LeftToeBase`;
  const outline = `mixamorig:Hips
  mixamorig:Spine
    mixamorig:Spine1${bothSides(arm, 'Left', 'Right')}
      mixamorig:Neck
        mixamorig:Head
          mixamorig:HeadTop_End${bothSides(leg, 'Left', 'Right')}`;
  const s = summary(findHumanoid(bodyJoints(rig(outline))));
  assert.deepEqual(s.arm, ['mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand']);
  assert.deepEqual([s.hips, s.head, s.leg[0]], ['mixamorig:Hips', 'mixamorig:Head', 'mixamorig:LeftUpLeg']);
});

test('KayKit, which has no clavicles, neck or fingers', () => {
  const arm = `
        upperarm.l
          lowerarm.l
            wrist.l
              hand.l
                handslot.l`;
  const leg = `
    upperleg.l
      lowerleg.l
        foot.l
          toes.l`;
  const outline = `root
  hips
    spine
      chest${bothSides(arm, '.l', '.r')}
        head${bothSides(leg, '.l', '.r')}`;
  assert.deepEqual(summary(findHumanoid(bodyJoints(rig(outline)))), {
    hips: 'hips', spine: ['spine', 'chest'], neck: [], head: 'head',
    arm: [null, 'upperarm.l', 'lowerarm.l', 'wrist.l'], fingers: [],
    leg: ['upperleg.l', 'lowerleg.l', 'foot.l', 'toes.l'],
  });
});

test('anything else is left as bones', () => {
  assert.equal(findHumanoid(bodyJoints(rig('hips\n  spine\n    head\n  tail_01\n    tail_02'))), null);
});
