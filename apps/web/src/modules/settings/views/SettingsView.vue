<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Tabs, TabsList, TabsTrigger } from '@ui/tabs'
import ConnectionsTab from '@settings/components/ConnectionsTab.vue'
import ModelsTab from '@settings/components/ModelsTab.vue'
import ArtStylesTab from '@art-styles/components/ArtStylesTab.vue'
import PromptsTab from '@prompts/components/PromptsTab.vue'
import UsageTab from '@production/components/UsageTab.vue'

type SettingsTab = 'connections' | 'models' | 'art-styles' | 'prompts' | 'usage'

const VALID_TABS: readonly SettingsTab[] = [
  'connections',
  'models',
  'art-styles',
  'prompts',
  'usage',
]

const route = useRoute()
const router = useRouter()

const activeTab = computed<SettingsTab>(() => {
  const raw = typeof route.query.tab === 'string' ? route.query.tab : ''
  return VALID_TABS.includes(raw as SettingsTab) ? (raw as SettingsTab) : 'connections'
})

const setActiveTab = (value: string | number) => {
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

  <Tabs :model-value="activeTab" class="mb-4" @update:model-value="setActiveTab">
    <TabsList class="h-auto flex-wrap">
      <TabsTrigger value="connections">Connections</TabsTrigger>
      <TabsTrigger value="models">Models</TabsTrigger>
      <TabsTrigger value="art-styles">Art Styles</TabsTrigger>
      <TabsTrigger value="prompts">Prompts</TabsTrigger>
      <TabsTrigger value="usage">Usage</TabsTrigger>
    </TabsList>
  </Tabs>

  <ConnectionsTab v-if="activeTab === 'connections'" />
  <ModelsTab v-else-if="activeTab === 'models'" />
  <ArtStylesTab v-else-if="activeTab === 'art-styles'" />
  <PromptsTab v-else-if="activeTab === 'prompts'" />
  <UsageTab v-else-if="activeTab === 'usage'" />
</template>
