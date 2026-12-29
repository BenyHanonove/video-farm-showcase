<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { AcceptableValue } from 'reka-ui'
import { Clock, DollarSign, Layers, Server } from 'lucide-vue-next'
import { Alert, AlertDescription } from '@ui/alert'
import { Card } from '@ui/card'
import { FormField } from '@ui/form-field'
import { Progress } from '@ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui/select'
import { Separator } from '@ui/separator'
import { Skeleton } from '@ui/skeleton'
import { ChannelsStore } from '@channels/composables/channels.store'
import { ProductionStore } from '@production/composables/production.store'
import { formatUsd } from '@shared/utils/formatters.util'

const channelsStore = ChannelsStore()
const productionStore = ProductionStore()

const ALL_CHANNELS_SENTINEL = '__all__'
const selectedChannelId = ref<string | undefined>(undefined)

const selectedChannelValue = computed(() => selectedChannelId.value ?? ALL_CHANNELS_SENTINEL)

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

const setChannelFilter = (value: AcceptableValue) => {
  if (typeof value !== 'string') return
  selectedChannelId.value = value === ALL_CHANNELS_SENTINEL ? undefined : value
  void load()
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
  <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
    <div class="text-sm text-muted-foreground">
      Render fleet queue status and production spend breakdown
    </div>
    <FormField label="Channel" html-for="usage-channel-filter" class="w-full sm:w-64">
      <Select :model-value="selectedChannelValue" @update:model-value="setChannelFilter">
        <SelectTrigger id="usage-channel-filter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem :value="ALL_CHANNELS_SENTINEL">All channels</SelectItem>
          <SelectItem v-for="ch in channelsStore.channels" :key="ch.id" :value="ch.id">
            {{ ch.name }}
          </SelectItem>
        </SelectContent>
      </Select>
    </FormField>
  </div>

  <Progress v-if="isLoading" class="mb-4" />

  <Alert v-if="productionStore.error" variant="destructive" class="mb-4">
    <AlertDescription>{{ productionStore.error }}</AlertDescription>
  </Alert>

  <div class="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
    <template v-if="isLoading && !productionStore.costs && !productionStore.renderFleet">
      <Skeleton v-for="n in 4" :key="n" class="h-32 w-full rounded-xl" />
    </template>
    <template v-else>
      <MetricCard
        title="Total Spend"
        :value="formatUsd(productionStore.costs?.totalUsd)"
        subtitle="Filtered production cost"
        badge="USD"
        :icon="DollarSign"
        color="success"
      />
      <MetricCard
        title="Render Queue Depth"
        :value="productionStore.renderFleet?.queueDepth ?? 0"
        subtitle="SQS visible + in-flight"
        :badge="(productionStore.renderFleet?.queueDepth ?? 0) > 0 ? 'Active' : 'Idle'"
        :icon="Layers"
        color="warning"
      />
      <MetricCard
        title="Running Jobs"
        :value="productionStore.renderFleet?.jobs.running ?? 0"
        subtitle="Active EC2 renders"
        badge="Workers"
        :icon="Server"
        color="secondary"
      />
      <MetricCard
        title="Queued Jobs"
        :value="productionStore.renderFleet?.jobs.queued ?? 0"
        subtitle="Waiting in DynamoDB"
        badge="Queue"
        :icon="Clock"
        color="primary"
      />
    </template>
  </div>

  <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
    <Card class="flex h-full flex-col p-4">
      <div class="mb-3 flex items-center justify-between">
        <span class="text-lg font-bold">Spend by Step</span>
        <span class="text-xs text-muted-foreground">Proportional share</span>
      </div>
      <Separator class="mb-4" />
      <Skeleton v-if="productionStore.loadingCosts && !productionStore.costs" class="h-44 w-full rounded-lg" />
      <div v-else-if="stepRows.length === 0" class="py-6 text-center text-sm text-muted-foreground">
        No cost data recorded yet
      </div>
      <div v-else class="flex flex-col gap-4">
        <div v-for="row in stepRows" :key="row.step">
          <div class="mb-1 flex items-center justify-between text-sm">
            <span class="font-medium capitalize">{{ row.step }}</span>
            <span>
              <strong>{{ formatUsd(row.usd) }}</strong>
              <span class="ml-1 text-xs text-muted-foreground">({{ row.pct }}%)</span>
            </span>
          </div>
          <Progress :model-value="row.pct" class="h-2" />
        </div>
      </div>
    </Card>

    <Card class="flex h-full flex-col p-4">
      <div class="mb-3 flex items-center justify-between">
        <span class="text-lg font-bold">Spend by Model</span>
        <span class="text-xs text-muted-foreground">By provider model ID</span>
      </div>
      <Separator class="mb-4" />
      <Skeleton v-if="productionStore.loadingCosts && !productionStore.costs" class="h-44 w-full rounded-lg" />
      <div v-else-if="modelRows.length === 0" class="py-6 text-center text-sm text-muted-foreground">
        No model cost data recorded yet
      </div>
      <div v-else class="flex flex-col gap-4">
        <div v-for="row in modelRows" :key="row.model">
          <div class="mb-1 flex items-center justify-between gap-2 text-sm">
            <span class="truncate font-medium">{{ row.model }}</span>
            <span class="shrink-0">
              <strong>{{ formatUsd(row.usd) }}</strong>
              <span class="ml-1 text-xs text-muted-foreground">({{ row.pct }}%)</span>
            </span>
          </div>
          <Progress :model-value="row.pct" class="h-2 [&>div]:bg-secondary" />
        </div>
      </div>
    </Card>
  </div>
</template>
