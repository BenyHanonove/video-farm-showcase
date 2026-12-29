import { createVuetify } from 'vuetify'
import { aliases, mdi } from 'vuetify/iconsets/mdi'
import { darkTheme, lightTheme } from './theme'

// Vuetify plugin instance with default component density and theme
export const vuetify = createVuetify({
  icons: {
    defaultSet: 'mdi',
    aliases,
    sets: { mdi },
  },
  theme: {
    defaultTheme: 'system',
    themes: {
      light: lightTheme,
      dark: darkTheme,
    },
  },
  defaults: {
    VCard: {
      rounded: 'lg',
      variant: 'elevated',
      elevation: 1,
    },
    VBtn: {
      rounded: 'lg',
      variant: 'flat',
      class: 'text-none font-weight-medium',
    },
    VTextField: {
      variant: 'outlined',
      density: 'compact',
      rounded: 'lg',
      hideDetails: 'auto',
    },
    VTextarea: {
      variant: 'outlined',
      density: 'compact',
      rounded: 'lg',
      hideDetails: 'auto',
    },
    VSelect: {
      variant: 'outlined',
      density: 'compact',
      rounded: 'lg',
      hideDetails: 'auto',
    },
    VChip: {
      size: 'small',
      label: true,
    },
  },
})
