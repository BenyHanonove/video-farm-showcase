import { ref } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { ProductionStore } from '@production/composables/production.store'
import { InsightsStore } from '@insights/composables/insights.store'
import { SettingsStore } from '@settings/composables/settings.store'

const initialized = ref(false)
const initializing = ref(false)

// Preload all base drawer modules once per authenticated session (bar-ops-dashboard pattern)
export function useAppInitialization() {
  const loadDashboardData = async () => {
    if (initialized.value || initializing.value) return
    initializing.value = true

    const channelsStore = ChannelsStore()
    const pitchesStore = PitchesStore()
    const productionStore = ProductionStore()
    const insightsStore = InsightsStore()
    const settingsStore = SettingsStore()

    try {
      await Promise.allSettled([
        channelsStore.fetchChannels(),
        pitchesStore.fetchPitches({ limit: 50 }),
        productionStore.fetchVideos({ limit: 50 }),
        productionStore.fetchCosts(),
        productionStore.fetchRenderFleet(),
        insightsStore.fetchSummary(28),
        insightsStore.fetchYoutubeLinks(),
        settingsStore.fetchAll(),
      ])
      initialized.value = true
    } finally {
      initializing.value = false
    }
  }

  const resetInitialization = () => {
    initialized.value = false
    initializing.value = false
  }

  return {
    initialized,
    initializing,
    loadDashboardData,
    resetInitialization,
  }
}
