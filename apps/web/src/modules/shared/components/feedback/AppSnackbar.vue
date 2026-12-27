<script setup lang="ts">
import { SnackbarStore } from '@shared/composables/snackbar.store'

const snackbar = SnackbarStore()
</script>

<template>
  <v-snackbar
    v-model="snackbar.show"
    :color="snackbar.color"
    :timeout="snackbar.timeout"
    location="bottom right"
  >
    {{ snackbar.message }}
    <template #actions>
      <v-btn variant="text" icon="mdi-close" size="small" @click="snackbar.close()" />
    </template>
  </v-snackbar>
</template>
