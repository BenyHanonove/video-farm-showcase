import type { ThemeDefinition } from 'vuetify'

// Light theme palette — Nocturne Plum (Vuetify theme tokens, no custom CSS)
export const lightTheme: ThemeDefinition = {
  dark: false,
  colors: {
    primary: '#9D174D',
    'on-primary': '#FFFFFF',
    secondary: '#4C1D95',
    'on-secondary': '#FFFFFF',
    accent: '#DB2777',
    background: '#F8F6F9',
    'on-background': '#1F1724',
    surface: '#FFFFFF',
    'on-surface': '#1F1724',
    'surface-subtle': '#F4F0F7',
    'on-surface-subtle': '#1F1724',
    error: '#DC2626',
    warning: '#D97706',
    info: '#2563EB',
    success: '#059669',
  },
}

// Dark theme palette — Nocturne Plum (Vuetify theme tokens, no custom CSS)
export const darkTheme: ThemeDefinition = {
  dark: true,
  colors: {
    primary: '#DB2777',
    'on-primary': '#FFFFFF',
    secondary: '#A855F7',
    'on-secondary': '#FFFFFF',
    accent: '#F472B6',
    background: '#0E0B10',
    'on-background': '#FAF5FF',
    surface: '#18131C',
    'on-surface': '#FAF5FF',
    'surface-subtle': '#211A27',
    'on-surface-subtle': '#FAF5FF',
    error: '#FB7185',
    warning: '#FBBF24',
    info: '#60A5FA',
    success: '#34D399',
  },
}
