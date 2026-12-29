<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { ProductionStore } from '@production/composables/production.store'
import { formatUsd } from '@shared/utils/formatters.util'

const channelsStore = ChannelsStore()
const productionStore = ProductionStore()

const selectedChannelId = ref<string | undefined>(undefined)

const isLoading = computed(() => productionStore.loadingCosts || productionStore.loadingFleet)
const totalUsd = computed(() => productionStore.costs?.totalUsd ?? 0)

const stepRows = computed(() =>
  Object.entries(productionStore.costs?.byStep ?? {})
    .map(([step, usd]) => ({
      step,
      usd,
      pct: totalUsd.value > 0 ? Math.round((usd / totalUsd.value) * 100) : 0,
    }))
    .sort((a, b) => b.usd - a.usd),
)

const modelRows = computed(() =>
  Object.entries(productionStore.costs?.byModel ?? {})
    .map(([model, usd]) => ({
      model,
      usd,
      pct: totalUsd.value > 0 ? Math.round((usd / totalUsd.value) * 100) : 0,
    }))
    .sort((a, b) => b.usd - a.usd),
)

const load = async () => {
  await Promise.all([
    productionStore.fetchCosts({ channelId: selectedChannelId.value }),
    productionStore.fetchRenderFleet(),
  ])
}

onMounted(() => {
  if (!productionStore.costs && !productionStore.loadingCosts) {
    void productionStore.fetchCosts({ channelId: selectedChannelId.value })
  }
  if (!productionStore.renderFleet && !productionStore.loadingFleet) {
    void productionStore.fetchRenderFleet()
  }
})
</script>

<template>
  <div class="d-flex flex-wrap align-center justify-space-between ga-3 mb-4">
    <div class="text-body-2 text-medium-emphasis">
      Render fleet queue status and production spend breakdown
    </div>
    <v-select
      v-model="selectedChannelId"
      :items="channelsStore.channels"
      item-title="name"
      item-value="id"
      label="Channel"
      density="compact"
      clearable
      hide-details
      min-width="220"
      max-width="320"
      @update:model-value="load"
    />
  </div>

  <v-progress-linear v-if="isLoading" indeterminate color="primary" class="mb-4" />

  <v-alert v-if="productionStore.error" type="error" variant="tonal" class="mb-4">
    {{ productionStore.error }}
  </v-alert>

  <v-row align="stretch" class="mb-4">
    <template v-if="isLoading && !productionStore.costs && !productionStore.renderFleet">
      <v-col v-for="n in 4" :key="n" cols="12" sm="6" md="3">
        <v-skeleton-loader type="article" class="rounded-lg" />
      </v-col>
    </template>
    <template v-else>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Total Spend"
          :value="formatUsd(productionStore.costs?.totalUsd)"
          subtitle="Filtered production cost"
          badge="USD"
          icon="mdi-currency-usd"
          color="success"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Render Queue Depth"
          :value="productionStore.renderFleet?.queueDepth ?? 0"
          subtitle="SQS visible + in-flight"
          :badge="(productionStore.renderFleet?.queueDepth ?? 0) > 0 ? 'Active' : 'Idle'"
          icon="mdi-tray-full"
          color="warning"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Running Jobs"
          :value="productionStore.renderFleet?.jobs.running ?? 0"
          subtitle="Active EC2 renders"
          badge="Workers"
          icon="mdi-cog-play"
          color="secondary"
        />
      </v-col>
      <v-col cols="12" sm="6" md="3">
        <MetricCard
          title="Queued Jobs"
          :value="productionStore.renderFleet?.jobs.queued ?? 0"
          subtitle="Waiting in DynamoDB"
          badge="Queue"
          icon="mdi-clock-outline"
          color="primary"
        />
      </v-col>
    </template>
  </v-row>

  <v-row align="stretch">
    <v-col cols="12" lg="6">
      <v-card class="pa-4 d-flex flex-column" height="100%">
        <div class="d-flex align-center justify-space-between mb-3">
          <span class="text-h6 font-weight-bold">Spend by Step</span>
          <span class="text-caption text-medium-emphasis">Proportional share</span>
        </div>
        <v-divider class="mb-4" />
        <v-skeleton-loader v-if="productionStore.loadingCosts && !productionStore.costs" type="list-item-two-line@4" />
        <div v-else-if="stepRows.length === 0" class="text-body-2 text-medium-emphasis text-center py-6">
          No cost data recorded yet
        </div>
        <div v-else class="d-flex flex-column ga-4">
          <div v-for="row in stepRows" :key="row.step">
            <div class="d-flex align-center justify-space-between text-body-2 mb-1">
              <span class="font-weight-medium text-capitalize">{{ row.step }}</span>
              <span>
                <strong>{{ formatUsd(row.usd) }}</strong>
                <span class="text-caption text-medium-emphasis ml-1">({{ row.pct }}%)</span>
              </span>
            </div>
            <v-progress-linear :model-value="row.pct" color="primary" height="8" rounded />
          </div>
        </div>
      </v-card>
    </v-col>

    <v-col cols="12" lg="6">
      <v-card class="pa-4 d-flex flex-column" height="100%">
        <div class="d-flex align-center justify-space-between mb-3">
          <span class="text-h6 font-weight-bold">Spend by Model</span>
          <span class="text-caption text-medium-emphasis">By provider model ID</span>
        </div>
        <v-divider class="mb-4" />
        <v-skeleton-loader v-if="productionStore.loadingCosts && !productionStore.costs" type="list-item-two-line@4" />
        <div v-else-if="modelRows.length === 0" class="text-body-2 text-medium-emphasis text-center py-6">
          No model cost data recorded yet
        </div>
        <div v-else class="d-flex flex-column ga-4">
          <div v-for="row in modelRows" :key="row.model">
            <div class="d-flex align-center justify-space-between text-body-2 ga-2 mb-1">
              <span class="font-weight-medium text-truncate">{{ row.model }}</span>
              <span class="flex-shrink-0">
                <strong>{{ formatUsd(row.usd) }}</strong>
                <span class="text-caption text-medium-emphasis ml-1">({{ row.pct }}%)</span>
              </span>
            </div>
            <v-progress-linear :model-value="row.pct" color="secondary" height="8" rounded />
          </div>
        </div>
      </v-card>
    </v-col>
  </v-row>
</template>
