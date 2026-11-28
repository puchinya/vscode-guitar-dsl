<script setup lang="ts">
import type { TabViewItem } from '../types/tabView';

defineProps<{
  items: readonly TabViewItem[];
  activeKey: string | null;
}>();

const emit = defineEmits<{
  activate: [key: string];
  close: [key: string];
}>();
</script>

<template>
  <div class="document-tabs" role="tablist">
    <div v-for="item in items" :key="item.key" class="tab" :class="{ active: item.key === activeKey }" :data-tab-key="item.key">
      <button type="button" role="tab" :aria-selected="item.key === activeKey" :title="item.title" @click="emit('activate', item.key)">{{ item.label }}</button>
      <slot name="trailing" :item="item" />
      <button
        v-if="item.closable"
        type="button"
        class="tab-close"
        :aria-label="item.closeLabel ?? item.label"
        :title="item.closeLabel ?? item.label"
        @click.stop="emit('close', item.key)"
      ><svg class="web-icon" viewBox="0 0 24 24" aria-hidden="true"><use href="#ic-close"></use></svg></button>
    </div>
  </div>
</template>
