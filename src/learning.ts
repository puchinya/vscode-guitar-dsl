import { getLearningCatalog } from '@guitardsl/learning';

/** Read-only Extension host access to the locally bundled shared learning catalog. */
export function getExtensionLearningCatalog() {
  return getLearningCatalog();
}
