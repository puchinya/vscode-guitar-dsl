import * as assert from 'assert';
import { inspectorPropertyReady, type InspectorPropertyObservation } from '../e2e/inspectorReadiness';

describe('Inspector E2E property readiness', () => {
  it('rejects a mounted input until the selected tab and current document are projected', () => {
    const ready: InspectorPropertyObservation = {
      uri: 'file:///score.gd', version: 4, selected: 'true', visible: true, enabled: true, value: '120'
    };
    for (const stale of [
      { ...ready, uri: 'file:///other.gd' }, { ...ready, version: 3 },
      { ...ready, selected: 'false' }, { ...ready, visible: false },
      { ...ready, enabled: false }, { ...ready, value: '100' }
    ]) {
      assert.strictEqual(inspectorPropertyReady(stale, ready.uri!, ready.version, ready.value!), false);
    }
    assert.strictEqual(inspectorPropertyReady(ready, ready.uri!, ready.version, ready.value!), true);
  });
});
