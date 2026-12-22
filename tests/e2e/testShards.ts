import type Mocha from 'mocha';

/** Complementary groups keep stateful Preview and Inspector acceptance tests in separate VS Code profiles. */
export const E2E_SHARDS = ['preview', 'inspector', 'other'] as const;
export type E2EShard = typeof E2E_SHARDS[number];

const preview = 'Issue #(?:155|162|164)\\b';
const inspector = 'Issue #(?:212|217)\\b|P145 Preview settings|ED-01/ED-02';

export function applyE2EShard(mocha: Mocha): void {
  const shard = process.env.GUITARDSL_E2E_SHARD;
  if (!shard) return;
  if (!E2E_SHARDS.includes(shard as E2EShard)) throw new Error('Unknown E2E shard: ' + shard);
  if (shard === 'preview') mocha.grep(preview);
  else if (shard === 'inspector') mocha.grep(inspector);
  else {
    mocha.grep('(?:' + preview + ')|(?:' + inspector + ')');
    mocha.invert();
  }
}
