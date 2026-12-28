<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ChannelsStore } from '@channels/composables/channels.store'
import { PitchesStore } from '@pitches/composables/pitches.store'
import { SnackbarStore } from '@shared/composables/snackbar.store'
import { PITCH_STATUSES, type IPitch, type PitchStatus } from '@pitches/types/IPitch.types'
import GeneratePitchesDialog from '@pitches/components/GeneratePitchesDialog.vue'
import PitchReviewDialog from '@pitches/components/PitchReviewDialog.vue'
import PitchEditorDialog from '@pitches/components/PitchEditorDialog.vue'
import PitchCreateDialog from '@pitches/components/PitchCreateDialog.vue'
import { formatDateTime } from '@shared/utils/formatters.util'

const route = useRoute()
const channelsStore = ChannelsStore()
const pitchesStore = PitchesStore()
const snackbar = SnackbarStore()

const selectedChannelId = ref<string | undefined>(
  typeof route.query.channelId === 'string' ? route.query.channelId : undefined,
)
const selectedStatus = ref<'all' | PitchStatus>('all')
const selectedIds = ref<string[]>([])
const generateDialog = ref(false)
const reviewDialog = ref(false)
const editorDialog = ref(false)
const createDialog = ref(false)

const pendingCount = computed(
  () => pitchesStore.pitches.filter((p) => p.status === 'pending_review').length,
)
const approvedCount = computed(
  () => pitchesStore.pitches.filter((p) => p.status === 'approved').length,
)
const activeGenCount = computed(
  () => pitchesStore.pitches.filter((p) => p.status === 'generating' || p.status === 'revising').length,
)

const load = async () => {
  await pitchesStore.fetchPitches({
    channelId: selectedChannelId.value,
    status: selectedStatus.value === 'all' ? undefined : selectedStatus.value,
  })
}

const channelName = (id: string) => channelsStore.get(id)?.name ?? id

const toggleSelected = (id: string) => {
  if (selectedIds.value.includes(id)) {
    selectedIds.value = selectedIds.value.filter((item) => item !== id)
  } else {
    selectedIds.value = [...selectedIds.value, id]
  }
}

const openReview = async (pitch: IPitch) => {
  pitchesStore.selectedPitch = pitch
  reviewDialog.value = true
  await pitchesStore.fetchPitch(pitch.id)
}

const openEditor = async (pitch: IPitch) => {
  pitchesStore.selectedPitch = pitch
  editorDialog.value = true
  await pitchesStore.fetchPitch(pitch.id)
}

// A new pitch opens in the editor, where its thumbnail can be drawn
const openCreated = async (id: string) => {
  pitchesStore.selectedPitch = null
  editorDialog.value = true
  await pitchesStore.fetchPitch(id)
}

const handleBatch = async (action: 'approve' | 'reject') => {
  if (selectedIds.value.length === 0) return
  const res = await pitchesStore.batchPitches(
    action === 'approve' ? { approve: selectedIds.value } : { reject: selectedIds.value },
  )
  if (res) {
    snackbar.success(`Batch ${action} processed (${res.length} items)`)
    selectedIds.value = []
  } else if (pitchesStore.error) {
    snackbar.error(pitchesStore.error)
  }
}

onMounted(async () => {
  if (selectedChannelId.value) {
    await load()
  }
})
</script>

<template>
  <PageHeader title="Pitches" subtitle="Generate, revise, and approve video concepts before production">
    <template #actions>
      <v-btn variant="outlined" prepend-icon="mdi-plus" class="mr-2" @click="createDialog = true">
        New Pitch
      </v-btn>
      <v-btn color="primary" prepend-icon="mdi-auto-fix" @click="generateDialog = true">
        Generate Pitches
      </v-btn>
    </template>
  </PageHeader>

  <v-progress-linear v-if="pitchesStore.loading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="pitchesStore.error" type="error" variant="tonal" class="mb-4">
    {{ pitchesStore.error }}
  </v-alert>

  <!-- 4 KPI Cards -->
  <v-row align="stretch" class="mb-4">
    <template v-if="pitchesStore.loading && pitchesStore.pitches.length === 0">
      <v-col v-for="n in 4" :key="n" cols="12" sm="6" md="3">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </template>
    <template v-else>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Total Pitches"
          :value="pitchesStore.pitches.length"
          subtitle="Loaded concepts"
          :badge="`${channelsStore.channels.length} channels`"
          icon="mdi-lightbulb-outline"
          color="primary"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Pending Review"
          :value="pendingCount"
          subtitle="Ready for decision"
          :badge="pendingCount > 0 ? 'Action needed' : 'Clear'"
          icon="mdi-clock-alert-outline"
          color="warning"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Approved"
          :value="approvedCount"
          subtitle="Sent to production"
          badge="Ready"
          icon="mdi-check-circle-outline"
          color="success"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Generating / Revising"
          :value="activeGenCount"
          subtitle="AI jobs in flight"
          badge="Live"
          icon="mdi-auto-fix"
          color="secondary"
        />
      </v-col>
    </template>
  </v-row>

  <v-card class="pa-4">
    <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
      <div class="d-flex flex-wrap align-center ga-3 flex-grow-1">
        <v-select
          v-model="selectedChannelId"
          :items="channelsStore.channels"
          item-title="name"
          item-value="id"
          label="Channel"
          clearable
          max-width="240"
          @update:model-value="load"
        />
        <v-chip-group v-model="selectedStatus" mandatory color="primary" @update:model-value="load">
          <v-chip value="all" variant="tonal">All</v-chip>
          <v-chip v-for="st in PITCH_STATUSES" :key="st" :value="st" variant="tonal" class="text-capitalize">
            {{ st.replace(/_/g, ' ') }}
          </v-chip>
        </v-chip-group>
      </div>

      <div v-if="selectedIds.length > 0" class="d-flex ga-2">
        <v-btn color="success" variant="tonal" size="small" @click="handleBatch('approve')">
          Batch Approve ({{ selectedIds.length }})
        </v-btn>
        <v-btn color="error" variant="tonal" size="small" @click="handleBatch('reject')">
          Batch Reject ({{ selectedIds.length }})
        </v-btn>
      </div>
    </div>

    <v-divider class="mb-2" />

    <v-skeleton-loader
      v-if="pitchesStore.loading && pitchesStore.pitches.length === 0"
      type="list-item-three-line@5"
    />

    <EmptyState
      v-else-if="pitchesStore.pitches.length === 0"
      title="No pitches found"
      subtitle="Generate a batch of pitches for an approved channel."
      icon="mdi-lightbulb-outline"
    >
      <v-btn color="primary" prepend-icon="mdi-auto-fix" @click="generateDialog = true">
        Generate Pitches
      </v-btn>
    </EmptyState>

    <v-list v-else lines="three">
      <template v-for="(pitch, idx) in pitchesStore.pitches" :key="pitch.id">
        <v-list-item rounded="lg" @click="openReview(pitch)">
          <template #prepend>
            <v-checkbox-btn
              :model-value="selectedIds.includes(pitch.id)"
              @click.stop="toggleSelected(pitch.id)"
            />
          </template>

          <v-list-item-title class="d-flex align-center ga-2 font-weight-bold">
            <span>{{ pitch.title || 'Generating...' }}</span>
            <v-chip size="x-small" variant="outlined">Rev {{ pitch.revision }}</v-chip>
          </v-list-item-title>

          <v-list-item-subtitle class="mt-1">
            <div>{{ pitch.brief?.hook || 'Awaiting AI brief...' }}</div>
            <div class="text-caption mt-1">
              {{ channelName(pitch.channelId) }} · {{ formatDateTime(pitch.createdAt) }}
            </div>
          </v-list-item-subtitle>

          <template #append>
            <div class="d-flex align-center ga-3">
              <StatusChip :status="pitch.status" />
              <v-btn
                v-if="pitch.status === 'pending_review' || pitch.status === 'revising'"
                size="small"
                variant="text"
                prepend-icon="mdi-pencil-outline"
                @click.stop="openEditor(pitch)"
              >
                Edit
              </v-btn>
              <v-btn size="small" variant="text" color="primary" append-icon="mdi-arrow-right" @click.stop="openReview(pitch)">
                Review
              </v-btn>
            </div>
          </template>
        </v-list-item>
        <v-divider v-if="idx < pitchesStore.pitches.length - 1" />
      </template>
    </v-list>

    <div v-if="pitchesStore.nextCursor" class="d-flex justify-center mt-4">
      <v-btn variant="outlined" :loading="pitchesStore.loading" @click="pitchesStore.fetchPitches(undefined, true)">
        Load More
      </v-btn>
    </div>
  </v-card>

  <GeneratePitchesDialog v-model="generateDialog" />
  <PitchReviewDialog v-model="reviewDialog" :pitch="pitchesStore.selectedPitch" />
  <PitchEditorDialog v-model="editorDialog" :pitch="pitchesStore.selectedPitch" />
  <PitchCreateDialog v-model="createDialog" :default-channel-id="selectedChannelId" @created="openCreated" />
</template>
