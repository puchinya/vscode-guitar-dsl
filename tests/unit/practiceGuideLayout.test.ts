import * as assert from 'assert';
import {
  compactTechniqueOnsetPositions,
  enforceCompactTechniqueClearance,
  type CompactTechniquePlacement
} from '../../packages/ui/src/vue/practiceGuideLayout';

function paintedGap(items: readonly CompactTechniquePlacement[]): number {
  const [left, right] = [...items].sort((a, b) => (a.renderedCenterX ?? a.centerX) - (b.renderedCenterX ?? b.centerX));
  return (right.renderedCenterX ?? right.centerX) - right.paintedWidth * right.scale / 2
    - ((left.renderedCenterX ?? left.centerX) + left.paintedWidth * left.scale / 2);
}

describe('shared Practice Guide technique layout', () => {
  it('assigns distinct, evenly spaced positions to marks at one onset', () => {
    const positions = compactTechniqueOnsetPositions(34, 98, 3);
    assert.strictEqual(positions.length, 3);
    assert.ok(positions.every((position, index) => Math.abs(position - (34 + index * 64 / 3)) < 0.000001));
    assert.deepStrictEqual(compactTechniqueOnsetPositions(34, 98, 1), [34]);
    assert.deepStrictEqual(compactTechniqueOnsetPositions(34, 34, 2), [34, 34.001]);
  });

  it('shrinks a wave and attack to retain their one-pixel painted clearance', () => {
    const initial: CompactTechniquePlacement[] = [
      { centerX: 50, paintedWidth: 19.5, waveOffset: 0, waveGrid: 16, scale: 1 },
      { centerX: 70, paintedWidth: 19.5, waveOffset: 0, scale: 1 }
    ];
    assert.ok(Math.abs(paintedGap(initial) - 0.5) < 0.001);
    const packed = enforceCompactTechniqueClearance(initial, 120);
    assert.ok(paintedGap(packed) >= 0.99, `rendered gap ${paintedGap(packed)}`);
    assert.ok(packed.every(item => item.scale < 1 && !item.blocked));
  });

  it('uses the quarter-pixel wave-to-wave clearance', () => {
    const packed = enforceCompactTechniqueClearance([
      { centerX: 50, paintedWidth: 19.9, waveOffset: 0, waveGrid: 8, scale: 1 },
      { centerX: 70, paintedWidth: 19.9, waveOffset: 0, waveGrid: 16, scale: 1 }
    ], 120);
    assert.ok(paintedGap(packed) >= 0.24, `rendered gap ${paintedGap(packed)}`);
    assert.ok(packed.every(item => !item.blocked));
  });

  it('marks a geometrically impossible pair blocked while retaining both marks', () => {
    const packed = enforceCompactTechniqueClearance([
      { centerX: 50, paintedWidth: 20, waveOffset: 0, waveGrid: 16, scale: 1 },
      { centerX: 50, paintedWidth: 20, waveOffset: 0, scale: 0 }
    ], 120);
    assert.strictEqual(packed.length, 2);
    assert.ok(packed.every(item => item.blocked));
    assert.strictEqual(paintedGap(packed), 0);
  });
});
