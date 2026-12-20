import { createApp, defineComponent, h, nextTick, shallowRef, type Component } from 'vue';
import ChordEditor from './ChordEditor.vue';
import Inspector from './Inspector.vue';
import Preview from './Preview.vue';
import { isSurfaceHostMessage, isSurfaceSnapshot, sameSurfaceIdentity, type SurfaceAction, type SurfaceClientMessage, type SurfaceKind, type SurfacePort, type SurfaceSnapshot } from './model/protocol';
import type { PreviewPreferences } from './model/protocol';
import { normalizePreviewPreferences } from './model/previewPreferences';

const componentBySurface: Record<SurfaceKind, Component> = { preview: Preview, inspector: Inspector, chord: ChordEditor };

export interface SurfaceHandle {
  readonly surfaceEpoch: string;
  getSnapshot(): SurfaceSnapshot | undefined;
  applySnapshot(snapshot: SurfaceSnapshot): Promise<boolean>;
  setReloadLock(lockId: string): Promise<boolean>;
  releaseReloadLock(lockId: string): void;
  dispose(): void;
}

function createEpoch(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues(bytes);
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

export function mountSurface(root: HTMLElement, kind: SurfaceKind, port: SurfacePort): SurfaceHandle {
  const surfaceEpoch = createEpoch();
  const snapshot = shallowRef<SurfaceSnapshot | undefined>();
  const componentRef = shallowRef<{ whenSnapshotApplied?: (revision: number) => Promise<void>;
    stopForReload?: (lockId: string) => Promise<boolean>; releaseReloadLock?: (lockId: string) => void }>();
  const reloadLockId = shallowRef<string>();
  const applied = new Map<string, string>();
  const applying = new Map<string, { fingerprint: string; promise: Promise<boolean> }>();
  const invalidatedIdentity = shallowRef<SurfaceSnapshot['identity']>();
  const previewPreferences = shallowRef<PreviewPreferences>(normalizePreviewPreferences(port.getPreferences?.()));
  let previewPreferencesInitialized = false;
  let invalidationWatermark = -1;
  let disposed = false;
  const component = componentBySurface[kind];

  const send = (message: SurfaceClientMessage): void => { void port.send(message); };
  const ack = (value: SurfaceSnapshot): void => send({
    type: 'snapshotApplied', surface: kind, surfaceEpoch, attemptId: value.attemptId,
    identity: value.identity, revision: value.revision
  });
  const applySnapshot = async (value: SurfaceSnapshot): Promise<boolean> => {
    if (disposed || !isSurfaceSnapshot(value, kind, surfaceEpoch)) return false;
    if (value.revision <= invalidationWatermark) return false;
    const fingerprint = JSON.stringify(value);
    const previous = applied.get(value.attemptId);
    if (previous !== undefined) {
      if (previous !== fingerprint) return false;
      ack(value);
      return true;
    }
    const pending = applying.get(value.attemptId);
    if (pending) {
      if (pending.fingerprint !== fingerprint) return false;
      return pending.promise;
    }
    const promise = (async () => {
      const testWindow = window as Window & {
        __guitarDslHoldSharedSnapshotBeforeApply?: (snapshot: SurfaceSnapshot) => Promise<void> | undefined;
        __guitarDslHoldSharedSnapshotApply?: (snapshot: SurfaceSnapshot) => Promise<void> | undefined;
      };
      const beforeApplyHold = testWindow.__guitarDslHoldSharedSnapshotBeforeApply?.(value);
      if (beforeApplyHold) await beforeApplyHold;
      if (disposed || value.revision <= invalidationWatermark
        || snapshot.value && value.revision < snapshot.value.revision) return false;
      if (kind === 'preview' && value.surface === 'preview' && !previewPreferencesInitialized) {
        previewPreferences.value = normalizePreviewPreferences(port.getPreferences?.() ?? value.preferences);
        previewPreferencesInitialized = true;
      }
      snapshot.value = value;
      await nextTick();
      if (kind === 'preview') await componentRef.value?.whenSnapshotApplied?.(value.revision);
      const hold = testWindow.__guitarDslHoldSharedSnapshotApply?.(value);
      if (hold) await hold;
      if (disposed || snapshot.value?.attemptId !== value.attemptId || value.revision <= invalidationWatermark) return false;
      port.setState(value);
      applied.set(value.attemptId, fingerprint);
      ack(value);
      return true;
    })();
    applying.set(value.attemptId, { fingerprint, promise });
    try {
      return await promise;
    } finally {
      if (applying.get(value.attemptId)?.promise === promise) applying.delete(value.attemptId);
    }
  };

  const onAction = (action: SurfaceAction): void => {
    const current = snapshot.value;
    if (!current || disposed || kind === 'preview' && reloadLockId.value) return;
    const validChordDraftDuringRefresh = kind === 'chord' && invalidatedIdentity.value !== undefined
      && sameSurfaceIdentity(current.identity, invalidatedIdentity.value);
    if (current.revision <= invalidationWatermark && !validChordDraftDuringRefresh) return;
    send({ type: 'action', surface: kind, surfaceEpoch, attemptId: current.attemptId, identity: current.identity, action });
  };

  const app = createApp(defineComponent({
    name: `GuitarDsl${kind[0].toUpperCase()}${kind.slice(1)}Surface`,
    setup() {
      return () => {
        const value = snapshot.value;
        if (!value) return h('div', { class: 'shared-surface-empty', 'aria-busy': 'true', 'data-surface': kind });
        const previewDocumentInvalidated = kind === 'preview' && invalidatedIdentity.value !== undefined
          && value.identity.documentUri !== invalidatedIdentity.value.documentUri;
        return h(component, { ref: componentRef, snapshot: value, onAction, playbackOwner: port.owner ?? 'web',
          ...(kind === 'preview' ? {
            preferences: previewPreferences.value,
            reloadLockId: reloadLockId.value,
            onPreferencesChange: (next: PreviewPreferences) => {
              const normalized = normalizePreviewPreferences(next);
              previewPreferences.value = normalized;
              port.setPreferences?.(normalized);
            const current = snapshot.value;
            if (current?.surface === 'preview') send({
              type: 'action', surface: 'preview', surfaceEpoch, attemptId: current.attemptId,
              identity: current.identity,
              action: { command: 'preview.preferencesChanged', payload: { ...normalized } }
            });
            }
          } : {}),
          ...(kind === 'preview' ? { invalidated: previewDocumentInvalidated } : {}) });
      };
    }
  }));
  app.mount(root);

  const unsubscribe = port.subscribe(message => {
    if (disposed || !isSurfaceHostMessage(message, kind, surfaceEpoch)) return;
    if (message.type === 'requestReady') {
      if (readyHeartbeat !== undefined) window.clearInterval(readyHeartbeat);
      readyHeartbeat = undefined;
      send({ type: 'surfaceReady', surface: kind, surfaceEpoch, challenge: message.challenge });
    } else if (message.type === 'invalidateSnapshot') {
      if (message.revision <= invalidationWatermark) return;
      invalidationWatermark = message.revision;
      invalidatedIdentity.value = message.identity;
      port.invalidateState?.(message.identity, message.revision);
      window.dispatchEvent(new CustomEvent('guitardsl-surface-invalidated', { detail: message }));
    } else {
      void applySnapshot(message.snapshot);
    }
  });
  const announceReady = (): void => send({ type: 'surfaceReady', surface: kind, surfaceEpoch });
  let readyHeartbeat: number | undefined;
  announceReady();
  readyHeartbeat = window.setInterval(announceReady, 250);
  const initial = port.getState();
  if (initial && isSurfaceSnapshot(initial, kind, surfaceEpoch)) void applySnapshot(initial);

  return {
    surfaceEpoch,
    getSnapshot: () => snapshot.value,
    applySnapshot,
    async setReloadLock(lockId) {
      if (disposed || kind !== 'preview' || !lockId || reloadLockId.value && reloadLockId.value !== lockId) return false;
      reloadLockId.value = lockId;
      await nextTick();
      if (disposed || reloadLockId.value !== lockId) return false;
      const stopped = componentRef.value ? await componentRef.value.stopForReload?.(lockId) : true;
      return stopped === true && !disposed && reloadLockId.value === lockId;
    },
    releaseReloadLock(lockId) {
      if (disposed || reloadLockId.value !== lockId) return;
      componentRef.value?.releaseReloadLock?.(lockId);
      reloadLockId.value = undefined;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (readyHeartbeat !== undefined) window.clearInterval(readyHeartbeat);
      readyHeartbeat = undefined;
      unsubscribe();
      app.unmount();
      applied.clear();
      applying.clear();
      invalidationWatermark = -1;
      snapshot.value = undefined;
    }
  };
}
