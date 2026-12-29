<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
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

const activeTab = computed<SettingsTab>({
  get() {
    const raw = typeof route.query.tab === 'string' ? route.query.tab : ''
    return VALID_TABS.includes(raw as SettingsTab) ? (raw as SettingsTab) : 'connections'
  },
  set(tab) {
    void router.replace({ name: 'settings', query: { ...route.query, tab } })
  },
})
</script>

<template>
  <PageHeader
    title="Settings"
    subtitle="Manage your connections, models, art styles, prompts, and usage"
  />

  <v-tabs v-model="activeTab" color="primary" class="mb-4">
    <v-tab value="connections">Connections</v-tab>
    <v-tab value="models">Models</v-tab>
    <v-tab value="art-styles">Art Styles</v-tab>
    <v-tab value="prompts">Prompts</v-tab>
    <v-tab value="usage">Usage</v-tab>
  </v-tabs>

  <ConnectionsTab v-if="activeTab === 'connections'" />
  <ModelsTab v-else-if="activeTab === 'models'" />
  <ArtStylesTab v-else-if="activeTab === 'art-styles'" />
  <PromptsTab v-else-if="activeTab === 'prompts'" />
  <UsageTab v-else-if="activeTab === 'usage'" />
</template>
