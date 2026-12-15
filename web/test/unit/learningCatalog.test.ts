import assert from 'node:assert/strict';
import test from 'node:test';
import { getLearningCatalog as getPackageCatalog } from '@guitardsl/learning';
import { createWorkspaceController } from '../../src/controllers/workspaceController';

test('Web workspace exposes the shared immutable learning catalog to its host', () => {
  const controller = createWorkspaceController();
  try {
    assert.strictEqual(controller.getLearningCatalog(), getPackageCatalog());
  } finally {
    controller.dispose();
  }
});
