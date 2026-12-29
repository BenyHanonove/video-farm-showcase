<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/select'
import { Tabs, TabsList, TabsTrigger } from '@ui/tabs'
import ConnectionsTab from '@settings/components/ConnectionsTab.vue'
import ModelsTab from '@settings/components/ModelsTab.vue'
import ArtStylesTab from '@art-styles/components/ArtStylesTab.vue'
import PromptsTab from '@prompts/components/PromptsTab.vue'
import UsageTab from '@production/components/UsageTab.vue'

type SettingsTab = 'connections' | 'models' | 'art-styles' | 'prompts' | 'usage'

const SETTINGS_TABS: readonly { value: SettingsTab; label: string }[] = [
  { value: 'connections', label: 'Connections' },
  { value: 'models', label: 'Models' },
  { value: 'art-styles', label: 'Art Styles' },
  { value: 'prompts', label: 'Prompts' },
  { value: 'usage', label: 'Usage' },
]

const VALID_TABS: readonly SettingsTab[] = SETTINGS_TABS.map((t) => t.value)

const route = useRoute()
const router = useRouter()

const activeTab = computed<SettingsTab>(() => {
  const raw = typeof route.query.tab === 'string' ? route.query.tab : ''
  return VALID_TABS.includes(raw as SettingsTab) ? (raw as SettingsTab) : 'connections'
})

const setActiveTab = (value: unknown) => {
  if (typeof value === 'string' && VALID_TABS.includes(value as SettingsTab)) {
    void router.replace({ name: 'settings', query: { ...route.query, tab: value } })
  }
}
</script>

<template>
  <PageHeader
    title="Settings"
    subtitle="Manage your connections, models, art styles, prompts, and usage"
  />

  <div class="@container mb-4">
    <div class="@md:hidden">
      <Select :model-value="activeTab" @update:model-value="setActiveTab">
        <SelectTrigger class="w-full" aria-label="Settings section">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="tab in SETTINGS_TABS" :key="tab.value" :value="tab.value">
            {{ tab.label }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <Tabs
      :model-value="activeTab"
      class="hidden @md:flex"
      @update:model-value="setActiveTab"
    >
      <TabsList>
        <TabsTrigger v-for="tab in SETTINGS_TABS" :key="tab.value" :value="tab.value">
          {{ tab.label }}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  </div>

  <ConnectionsTab v-if="activeTab === 'connections'" />
  <ModelsTab v-else-if="activeTab === 'models'" />
  <ArtStylesTab v-else-if="activeTab === 'art-styles'" />
  <PromptsTab v-else-if="activeTab === 'prompts'" />
  <UsageTab v-else-if="activeTab === 'usage'" />
</template>
