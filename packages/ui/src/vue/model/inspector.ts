import type { InspectorContextSnapshot, InspectorSnapshot } from './protocol';

export type InspectorDraftState = Pick<Extract<InspectorContextSnapshot, { kind: 'variables' }>, 'draftRevision' | 'selectedName'>;

export function canRetainInspectorDraft(previous: InspectorSnapshot, next: InspectorSnapshot): boolean {
  return previous.identity.documentUri === next.identity.documentUri
    && previous.identity.sessionGeneration === next.identity.sessionGeneration
    && previous.context.kind === 'variables'
    && next.context.kind === 'variables';
}

export function isCurrentInspectorIdentity(snapshot: InspectorSnapshot, identity: InspectorSnapshot['identity']): boolean {
  return snapshot.identity.documentUri === identity.documentUri
    && snapshot.identity.documentVersion === identity.documentVersion
    && snapshot.identity.inspectorGeneration === identity.inspectorGeneration
    && snapshot.identity.sessionGeneration === identity.sessionGeneration;
}
