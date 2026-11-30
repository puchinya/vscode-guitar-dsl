import { defineStore } from 'pinia';
import { shallowRef } from 'vue';
import type { DeveloperLogService, DeveloperLogSnapshot } from '../logging/developerLogService';

const initial: Readonly<DeveloperLogSnapshot> = Object.freeze({
  records: [], committedCount: 0, queuedCount: 0, droppedCount: 0, persistenceAvailable: true
});

export const useDeveloperLogStore = defineStore('developerLog', () => {
  const view = shallowRef<Readonly<DeveloperLogSnapshot>>(initial);
  let source: DeveloperLogService | undefined;
  let unsubscribe: (() => void) | undefined;
  function attach(service: DeveloperLogService): void {
    if (source === service) return;
    if (source) throw new Error('Developer Log store is already attached.');
    source = service;
    unsubscribe = service.subscribe(snapshot => { view.value = snapshot; });
  }
  function detach(): void {
    unsubscribe?.();
    unsubscribe = undefined;
    source = undefined;
    view.value = initial;
  }
  function service(): DeveloperLogService {
    if (!source) throw new Error('Developer Log store must be attached before use.');
    return source;
  }
  return { view, attach, detach, service };
});
