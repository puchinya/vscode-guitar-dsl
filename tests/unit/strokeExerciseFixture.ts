import type { Exercise } from '../../packages/learning/src';

export const strokeExerciseFixture: Exercise = {
  starterExampleId: 'stroke-basics-starter',
  solutionExampleId: 'stroke-basics-solution',
  hint: { ja: '2番目の方向を変更します。', en: 'Change the second direction.' },
  explanation: { ja: '2番目をアップにします。', en: 'Use an upstroke for the second note.' },
  checks: [
    { kind: 'measure-count', count: 1 },
    { kind: 'rhythm-directions', measure: 0, directions: ['down', 'up', 'down', 'down'] }
  ]
};
