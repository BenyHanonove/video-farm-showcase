import { createPinia } from 'pinia'
import piniaPluginPersistedstate from 'pinia-plugin-persistedstate'

// Central store exports (re-exported from each vertical module)
export { AuthStore } from '@auth/index'
export { ArtStylesStore } from '@art-styles/index'
export { ChannelsStore } from '@channels/index'
export { PitchesStore } from '@pitches/index'
export { ProductionStore } from '@production/index'
export { InsightsStore } from '@insights/index'
export { SettingsStore } from '@settings/index'
export { PromptsStore } from '@prompts/index'
export { SnackbarStore } from '@shared/index'

// Initialize Pinia with persisted state plugin
export const pinia = createPinia()
pinia.use(piniaPluginPersistedstate)
