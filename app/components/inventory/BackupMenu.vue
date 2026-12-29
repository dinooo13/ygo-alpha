<script setup lang="ts">
import { downloadBlob } from '~/utils/text-file'

/** "…" next to the inventory's actions: the whole inventory as a CSV file, and back in (ADR 0048). */
defineProps<{
  /** Nothing to export. */
  empty: boolean
}>()

const emit = defineEmits<{ imported: [] }>()

const { t } = useI18n()
const toast = useToast()
const apiError = useApiError()

const isImportOpen = ref(false)

async function download() {
  try {
    const file = await $fetch<Blob>('/api/inventory/export', { responseType: 'blob' })
    const name = `ygo-alpha-inventory-${new Date().toLocaleDateString('sv-SE')}.csv`
    downloadBlob(file, name)
    toast.add({ title: t('inventory.backup.exported', { name }), icon: 'i-lucide-check', color: 'success' })
  }
  catch (error) {
    toast.add({ title: apiError(error, 'inventory.backup.exportFailed'), color: 'error' })
  }
}
</script>

<template>
  <div>
    <UDropdownMenu
      :content="{ align: 'end' }"
      :items="[[
        { label: t('inventory.backup.export'), icon: 'i-lucide-file-down', disabled: empty, onSelect: download },
        { label: t('inventory.backup.import'), icon: 'i-lucide-file-up', onSelect: () => { isImportOpen = true } },
      ]]"
    >
      <UButton
        icon="i-lucide-more-horizontal"
        color="neutral"
        variant="outline"
        class="tap-target"
        :aria-label="t('inventory.backup.menu')"
      />
    </UDropdownMenu>

    <InventoryImportModal
      v-model:open="isImportOpen"
      @imported="emit('imported')"
    />
  </div>
</template>
