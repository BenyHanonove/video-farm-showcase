<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { type RouteLocationRaw, useRouter } from 'vue-router'
import {
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Clock,
  DollarSign,
  Eye,
  KeyRound,
  Plus,
  Sparkles,
  Tv,
  Wrench,
} from 'lucide-vue-next'
import { Alert } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { Skeleton } from '@ui/skeleton'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import WorkRow from '@channels/components/WorkRow.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
import { bucketOf, type Stage, stepLabel } from '@channels/utils/workflow.util'
import { InsightsStore } from '@insights/composables/insights.store'
import { ProductionStore } from '@production/composables/production.store'
import { SettingsStore } from '@settings/composables/settings.store'
import { useAppInitialization } from '@shared/composables/app-init.service'
import { usePolling } from '@shared/composables/usePolling.composable'
import { formatNumber, formatUsd } from '@shared/utils/formatters.util'

interface SetupStep {
  key: string
  title: string
  subtitle?: string
  to: RouteLocationRaw
}

type QueueFilter = 'all' | 'setup' | 'idea' | 'video'

const PIPELINE_STAGES: { key: Stage; label: string; dotVar: string }[] = [
  { key: 'idea', label: 'Idea', dotVar: 'var(--info)' },
  { key: 'script', label: 'Script', dotVar: 'var(--secondary)' },
  { key: 'building', label: 'Building', dotVar: 'var(--primary)' },
  { key: 'review', label: 'Review', dotVar: 'var(--warning)' },
  { key: 'publish', label: 'Publish', dotVar: 'var(--accent)' },
  { key: 'published', label: 'Published', dotVar: 'var(--success)' },
]

const COST_COLORS = [
  'var(--primary)',
  'var(--secondary)',
  'var(--info)',
  'var(--warning)',
  'var(--success)',
  'var(--accent)',
]

const router = useRouter()
const channelsStore = ChannelsStore()
const workStore = WorkStore()
const settingsStore = SettingsStore()
const productionStore = ProductionStore()
const insightsStore = InsightsStore()
const appInit = useAppInitialization()

const createChannelDialog = ref(false)
const queueFilter = ref<QueueFilter>('all')
const initialWorkLoaded = ref(false)

const channelsLoaded = computed(() => !appInit.initializing.value && !channelsStore.loading)
const hasNoChannels = computed(() => channelsLoaded.value && channelsStore.channels.length === 0)
const isInitialLoading = computed(
  () =>
    !channelsLoaded.value ||
    (!hasNoChannels.value && !initialWorkLoaded.value && workStore.loading),
)

const setupSteps = computed<SetupStep[]>(() => {
  const steps: SetupStep[] = []
  if (!settingsStore.keyStatus.configured) {
    steps.push({
      key: 'setup:openrouter-key',
      title: 'Add your OpenRouter key',
      to: { name: 'settings' },
    })
  }
  for (const channel of channelsStore.channels) {
    if (channel.bibleStatus === 'ready') {
      steps.push({
        key: `setup:bible:${channel.id}`,
        title: 'Approve the channel bible',
        subtitle: channel.name,
        to: { name: 'channel-detail', params: { id: channel.id }, query: { tab: 'setup' } },
      })
    }
  }
  return steps
})

const waitingIdeas = computed(() => workStore.waiting.filter((item) => item.kind === 'idea'))
const waitingVideos = computed(() => workStore.waiting.filter((item) => item.kind === 'video'))
const waitingCount = computed(() => setupSteps.value.length + workStore.waiting.length)

const filteredSetupSteps = computed(() =>
  queueFilter.value === 'all' || queueFilter.value === 'setup' ? setupSteps.value : [],
)

const filteredWaitingItems = computed(() => {
  if (queueFilter.value === 'setup') return []
  if (queueFilter.value === 'idea') return waitingIdeas.value
  if (queueFilter.value === 'video') return waitingVideos.value
  return workStore.waiting
})

const showEmptyWaiting = computed(
  () =>
    !workStore.error &&
    !workStore.loading &&
    setupSteps.value.length === 0 &&
    workStore.waiting.length === 0,
)

const showEmptyFiltered = computed(
  () =>
    !showEmptyWaiting.value &&
    !workStore.error &&
    queueFilter.value !== 'all' &&
    filteredSetupSteps.value.length === 0 &&
    filteredWaitingItems.value.length === 0,
)

const filterOptions = computed<{ key: QueueFilter; label: string; count: number }[]>(() => {
  const options: { key: QueueFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: waitingCount.value },
  ]
  if (setupSteps.value.length > 0) {
    options.push({ key: 'setup', label: 'Setup', count: setupSteps.value.length })
  }
  options.push({ key: 'idea', label: 'Ideas', count: waitingIdeas.value.length })
  options.push({ key: 'video', label: 'Videos', count: waitingVideos.value.length })
  return options
})

const waitingBreakdownText = computed(() => {
  const parts: string[] = []
  if (setupSteps.value.length > 0) {
    parts.push(`${setupSteps.value.length} setup`)
  }
  if (waitingIdeas.value.length > 0) {
    parts.push(`${waitingIdeas.value.length} ${waitingIdeas.value.length === 1 ? 'idea' : 'ideas'}`)
  }
  if (waitingVideos.value.length > 0) {
    parts.push(`${waitingVideos.value.length} ${waitingVideos.value.length === 1 ? 'video' : 'videos'}`)
  }
  return parts.length > 0 ? parts.join(' · ') : 'All caught up'
})

const allWorkItems = computed(() => [...workStore.waiting, ...workStore.inProgress])

const pipelineCounts = computed(() => {
  const counts: Record<Stage, number> = {
    idea: 0,
    script: 0,
    building: 0,
    review: 0,
    publish: 0,
    published: 0,
  }
  for (const item of allWorkItems.value) {
    const stage = item.stage
    if (stage in counts) counts[stage] += 1
  }
  return counts
})

const channelStats = computed(() =>
  channelsStore.channels.map((channel) => {
    const waiting = workStore.waiting.filter((item) => item.channelId === channel.id)
    const active = workStore.inProgress.filter((item) => item.channelId === channel.id)
    const reviews = waiting.filter((item) => bucketOf(item) === 'review').length
    const ideas = waiting.filter((item) => item.kind === 'idea').length
    const views = insightsStore.summary?.channels?.[channel.id]?.views ?? 0
    return {
      channel,
      ideas,
      reviews,
      activeCount: active.length,
      views,
      initials: channel.name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('') || 'VF',
    }
  }),
)

const formatCostStepLabel = (step: string): string => {
  const mapped = stepLabel(step)
  if (mapped !== 'Working') return mapped
  return step
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^./, (char) => char.toUpperCase())
}

const costBreakdown = computed(() => {
  const byStep = productionStore.costs?.byStep ?? {}
  const entries = Object.entries(byStep)
    .filter(([, amount]) => typeof amount === 'number' && amount > 0)
    .sort((a, b) => b[1] - a[1])
  const total = entries.reduce((sum, [, amount]) => sum + amount, 0)
  return entries.slice(0, 5).map(([step, amount], index) => ({
    key: step,
    label: formatCostStepLabel(step),
    amount,
    percent: total > 0 ? Math.max(4, Math.round((amount / total) * 100)) : 0,
    color: COST_COLORS[index % COST_COLORS.length]!,
  }))
})

const costDonutSegments = computed(() => {
  const circumference = 2 * Math.PI * 14
  let offset = 0
  return costBreakdown.value.map((entry) => {
    const len = (entry.percent / 100) * circumference
    const segment = {
      ...entry,
      dasharray: `${len.toFixed(2)} ${circumference.toFixed(2)}`,
      dashoffset: (-offset).toFixed(2),
    }
    offset += len
    return segment
  })
})

const bibleStatusLabel = (status: string): string => {
  if (status === 'approved') return 'Bible approved'
  if (status === 'ready') return 'Bible ready for review'
  return 'Setting up bible'
}

const channelName = (channelId: string): string | undefined => channelsStore.get(channelId)?.name

const openChannel = (id: string) => {
  void router.push({ name: 'channel-detail', params: { id } })
}

const openStep = (to: RouteLocationRaw) => {
  void router.push(to)
}

const poller = usePolling(async () => {
  await workStore.loadHome()
  return workStore.inProgress.length > 0
}, 4000)

const load = async () => {
  await workStore.loadHome()
  initialWorkLoaded.value = true
  if (workStore.inProgress.length > 0) {
    poller.start()
  } else {
    poller.stop()
  }
}

watch(
  () => workStore.inProgress.length,
  (count) => {
    if (count > 0) poller.start()
    else poller.stop()
  },
)

onMounted(() => {
  void load()
})
</script>

<template>
  <template v-if="isInitialLoading">
    <PageHeader title="Home" subtitle="What needs your attention right now">
      <template #actions>
        <Skeleton class="h-8 w-28 rounded-md" />
      </template>
    </PageHeader>

    <div class="space-y-6" data-testid="home-skeleton" aria-busy="true" aria-label="Loading dashboard">
      <!-- KPI Bento Row Skeleton -->
      <section class="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card v-for="n in 4" :key="n" class="flex flex-col justify-between gap-3 p-4 shadow-none">
          <div class="flex items-center justify-between gap-2">
            <Skeleton class="h-3.5 w-24 border-0" />
            <Skeleton class="size-8 rounded-lg border-0" />
          </div>
          <div class="space-y-2">
            <Skeleton class="h-7 w-16 border-0" />
            <Skeleton class="h-3 w-28 border-0" />
          </div>
        </Card>
      </section>

      <!-- Main Studio Grid Skeleton (Row-aligned bands) -->
      <div class="space-y-6">
        <!-- Row 1: Waiting + Your channels -->
        <div class="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
          <div class="flex min-w-0 flex-col gap-3 lg:col-span-8">
            <div class="flex h-8 items-center justify-between gap-3">
              <Skeleton class="h-6 w-40 border-0" />
              <div class="flex items-center gap-1.5">
                <Skeleton class="h-7 w-16 rounded-lg border-0" />
                <Skeleton class="h-7 w-20 rounded-lg border-0" />
                <Skeleton class="h-7 w-20 rounded-lg border-0" />
              </div>
            </div>
            <div class="flex flex-1 flex-col gap-2.5">
              <Card
                v-for="n in 2"
                :key="n"
                class="relative flex flex-1 flex-col gap-3 overflow-hidden p-3.5 pl-4 shadow-none sm:flex-row sm:items-center sm:gap-4 sm:p-4 sm:pl-5"
              >
                <span class="absolute inset-y-0 left-0 w-1 bg-border" aria-hidden="true" />
                <div class="flex min-w-0 flex-1 items-center gap-3.5">
                  <Skeleton class="hidden size-12 shrink-0 rounded-lg border-0 sm:block" />
                  <div class="min-w-0 flex-1 space-y-2">
                    <div class="flex items-center gap-2">
                      <Skeleton class="h-5 w-14 rounded-full border-0" />
                      <Skeleton class="h-3.5 w-24 border-0" />
                    </div>
                    <Skeleton class="h-4 w-4/5 border-0" />
                    <Skeleton class="h-3.5 w-3/5 border-0" />
                  </div>
                </div>
                <Skeleton class="h-8 w-28 shrink-0 self-end rounded-md border-0 sm:self-center" />
              </Card>
            </div>
          </div>

          <div class="flex min-w-0 flex-col gap-3 lg:col-span-4">
            <div class="flex h-8 items-center justify-between">
              <Skeleton class="h-6 w-32 border-0" />
              <Skeleton class="h-3.5 w-14 border-0" />
            </div>
            <Card class="flex flex-1 flex-col justify-between gap-3.5 p-4 shadow-none sm:p-5">
              <div class="space-y-3 rounded-lg border border-border p-3">
                <div class="flex items-center gap-2.5">
                  <Skeleton class="size-9 shrink-0 rounded-lg border-0" />
                  <div class="flex-1 space-y-1.5">
                    <Skeleton class="h-4 w-28 border-0" />
                    <Skeleton class="h-3 w-24 border-0" />
                  </div>
                </div>
                <div class="grid grid-cols-3 gap-2 border-t border-border pt-2.5">
                  <Skeleton v-for="n in 3" :key="n" class="mx-auto h-8 w-10 border-0" />
                </div>
              </div>
              <Skeleton class="h-8 w-full rounded-md border-0" />
            </Card>
          </div>
        </div>

        <!-- Row 2: Pipeline + Spend breakdown -->
        <div class="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
          <Card class="flex h-full flex-col justify-between gap-3.5 p-4 shadow-none sm:p-5 lg:col-span-8">
            <div class="flex items-center justify-between gap-2">
              <div class="space-y-1.5">
                <Skeleton class="h-5 w-36 border-0" />
                <Skeleton class="h-3 w-52 border-0" />
              </div>
              <Skeleton class="h-3.5 w-14 border-0" />
            </div>
            <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
              <div
                v-for="n in 6"
                :key="n"
                class="flex flex-col justify-between gap-2.5 rounded-lg border border-border bg-muted/30 p-3"
              >
                <div class="flex items-center justify-between gap-1">
                  <Skeleton class="h-3 w-12 border-0" />
                  <Skeleton class="size-2 rounded-full border-0" />
                </div>
                <Skeleton class="h-6 w-6 border-0" />
              </div>
            </div>
          </Card>

          <Card class="flex h-full flex-col justify-between gap-3.5 p-4 shadow-none sm:p-5 lg:col-span-4">
            <div class="flex items-center justify-between">
              <Skeleton class="h-4 w-32 border-0" />
              <Skeleton class="h-3.5 w-12 border-0" />
            </div>
            <div class="flex items-center gap-4">
              <Skeleton class="size-20 shrink-0 rounded-full border-0" />
              <div class="flex-1 space-y-2">
                <Skeleton v-for="n in 4" :key="n" class="h-3.5 w-full border-0" />
              </div>
            </div>
          </Card>
        </div>

        <!-- Row 3: In progress + Studio status -->
        <div class="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
          <div class="flex min-w-0 flex-col gap-3 lg:col-span-8">
            <Skeleton class="h-6 w-32 border-0" />
            <Card class="flex flex-1 items-center gap-3 border-dashed p-5 shadow-none">
              <Skeleton class="size-9 shrink-0 rounded-lg border-0" />
              <div class="flex-1 space-y-2">
                <Skeleton class="h-4 w-48 border-0" />
                <Skeleton class="h-3 w-64 max-w-full border-0" />
              </div>
            </Card>
          </div>
          <div class="flex min-w-0 flex-col gap-3 lg:col-span-4">
            <Skeleton class="h-6 w-28 border-0" />
            <Card class="flex flex-1 flex-col justify-center gap-2.5 p-4 shadow-none sm:p-5">
              <div v-for="n in 4" :key="n" class="flex items-center justify-between">
                <Skeleton class="h-3.5 w-24 border-0" />
                <Skeleton class="h-3.5 w-14 border-0" />
              </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  </template>

  <template v-else-if="hasNoChannels">
    <EmptyState
      title="Create your first channel"
      subtitle="Set up a channel, approve its bible, and start reviewing video ideas."
      icon="tv"
    >
      <Button type="button" @click="createChannelDialog = true">
        <Plus class="size-4" />
        Create your first channel
      </Button>
    </EmptyState>
  </template>

  <template v-else>
    <PageHeader title="Home" subtitle="What needs your attention right now">
      <template #actions>
        <Button type="button" size="sm" @click="createChannelDialog = true">
          <Plus class="size-4" />
          New channel
        </Button>
      </template>
    </PageHeader>

    <div class="space-y-6">
      <!-- KPI Bento Row (uniform height & baseline alignment) -->
      <section class="grid grid-cols-1 items-stretch gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Card class="flex h-full flex-col justify-between gap-3 p-4 shadow-none">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-muted-foreground">Needs attention</span>
            <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-warning/14 text-warning-text">
              <Clock class="size-4" aria-hidden="true" />
            </span>
          </div>
          <div class="space-y-1">
            <div class="flex items-baseline gap-2">
              <span class="text-2xl font-bold leading-none tabular-nums text-foreground">{{ waitingCount }}</span>
              <span
                class="text-xs font-medium"
                :class="waitingCount > 0 ? 'text-warning-text' : 'text-success-text'"
              >
                {{ waitingCount > 0 ? 'Action needed' : 'Clear' }}
              </span>
            </div>
            <p class="text-xs text-muted-foreground">{{ waitingBreakdownText }}</p>
          </div>
        </Card>

        <Card class="flex h-full flex-col justify-between gap-3 p-4 shadow-none">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-muted-foreground">Active builds</span>
            <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-info/12 text-info-text">
              <Clapperboard class="size-4" aria-hidden="true" />
            </span>
          </div>
          <div class="space-y-1">
            <div class="flex items-baseline gap-2">
              <span class="text-2xl font-bold leading-none tabular-nums text-foreground">{{ workStore.inProgress.length }}</span>
              <span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span
                  v-if="workStore.inProgress.length > 0"
                  class="size-1.5 rounded-full bg-success"
                  aria-hidden="true"
                />
                {{ workStore.inProgress.length > 0 ? 'In progress' : 'Workers idle' }}
              </span>
            </div>
            <p class="text-xs text-muted-foreground">
              {{ workStore.inProgress.length > 0 ? 'Auto-refreshing every 4s' : 'Ready for approved ideas' }}
            </p>
          </div>
        </Card>

        <Card class="flex h-full flex-col justify-between gap-3 p-4 shadow-none transition-colors hover:border-primary/50">
          <div class="flex items-center justify-between gap-2">
            <RouterLink
              :to="{ name: 'settings', query: { tab: 'usage' } }"
              class="text-xs font-medium text-muted-foreground transition-colors hover:text-primary hover:underline"
            >
              Spend: {{ formatUsd(productionStore.costs?.totalUsd) }}
            </RouterLink>
            <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
              <DollarSign class="size-4" aria-hidden="true" />
            </span>
          </div>
          <div class="space-y-1.5">
            <div class="flex items-baseline gap-2">
              <span class="text-2xl font-bold leading-none tabular-nums text-foreground">
                {{ formatUsd(productionStore.costs?.totalUsd) }}
              </span>
              <span class="text-xs text-muted-foreground">MTD</span>
            </div>
            <div v-if="costBreakdown.length > 0" class="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
              <div
                v-for="entry in costBreakdown"
                :key="entry.key"
                class="h-full"
                :style="{ width: `${entry.percent}%`, backgroundColor: entry.color }"
              />
            </div>
            <p v-else class="text-xs text-muted-foreground">View usage & model costs</p>
          </div>
        </Card>

        <Card class="flex h-full flex-col justify-between gap-3 p-4 shadow-none">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-muted-foreground">
              Views (28 days): {{ formatNumber(insightsStore.totalViews) }}
            </span>
            <span class="flex size-8 shrink-0 items-center justify-center rounded-lg bg-success/12 text-success-text">
              <Eye class="size-4" aria-hidden="true" />
            </span>
          </div>
          <div class="space-y-1">
            <div class="flex items-baseline gap-2">
              <span class="text-2xl font-bold leading-none tabular-nums text-foreground">
                {{ formatNumber(insightsStore.totalViews) }}
              </span>
              <span class="text-xs text-muted-foreground">28 days</span>
            </div>
            <p class="text-xs text-muted-foreground">
              <template v-if="insightsStore.totalRevenueUsd > 0">
                Est. revenue: {{ formatUsd(insightsStore.totalRevenueUsd) }}
              </template>
              <template v-else>
                {{ channelsStore.channels.length }} active
                {{ channelsStore.channels.length === 1 ? 'channel' : 'channels' }}
              </template>
            </p>
          </div>
        </Card>
      </section>

      <!-- Row-Aligned Main Studio Grid -->
      <div class="space-y-6">
        <!-- Row 1: Waiting for you | Your channels (flush top & bottom) -->
        <div class="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
          <section class="flex min-w-0 flex-col gap-3 lg:col-span-8">
            <div class="flex min-h-8 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h2 class="text-lg font-bold leading-tight text-foreground">Waiting for you ({{ waitingCount }})</h2>

              <div
                v-if="waitingCount > 0"
                class="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:pb-0"
                role="tablist"
                aria-label="Filter waiting items"
              >
                <button
                  v-for="opt in filterOptions"
                  :key="opt.key"
                  type="button"
                  role="tab"
                  :aria-selected="queueFilter === opt.key"
                  class="cursor-pointer whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors"
                  :class="
                    queueFilter === opt.key
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-muted-foreground hover:text-foreground'
                  "
                  @click="queueFilter = opt.key"
                >
                  {{ opt.label }} ({{ opt.count }})
                </button>
              </div>
            </div>

            <Alert v-if="workStore.error" variant="destructive">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <span>{{ workStore.error }}</span>
                <Button type="button" size="sm" variant="outline" @click="load">Retry</Button>
              </div>
            </Alert>

            <div
              v-if="filteredSetupSteps.length > 0 || filteredWaitingItems.length > 0"
              class="flex flex-1 flex-col gap-2.5"
            >
              <Card
                v-for="step in filteredSetupSteps"
                :key="step.key"
                class="group relative flex cursor-pointer items-center justify-between gap-3 overflow-hidden p-3.5 pl-4 shadow-none transition-colors hover:border-primary/60 sm:p-4 sm:pl-5"
                @click="openStep(step.to)"
              >
                <span class="absolute inset-y-0 left-0 w-1 bg-warning" aria-hidden="true" />
                <div class="flex min-w-0 flex-1 items-center gap-3">
                  <div
                    class="hidden size-10 shrink-0 items-center justify-center rounded-lg border border-warning/25 bg-warning/14 text-warning-text sm:flex"
                    aria-hidden="true"
                  >
                    <KeyRound v-if="step.key === 'setup:openrouter-key'" class="size-4" />
                    <Wrench v-else class="size-4" />
                  </div>
                  <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <Badge variant="warning">Setup</Badge>
                      <span v-if="step.subtitle" class="text-xs font-medium text-muted-foreground">
                        {{ step.subtitle }}
                      </span>
                    </div>
                    <div class="mt-1 text-sm font-semibold text-foreground transition-colors group-hover:text-primary sm:text-base">
                      {{ step.title }}
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  class="shrink-0 gap-1.5"
                  @click.stop="openStep(step.to)"
                >
                  Open
                  <ArrowRight class="size-3.5" aria-hidden="true" />
                </Button>
              </Card>

              <WorkRow
                v-for="item in filteredWaitingItems"
                :key="item.key"
                :item="item"
                :channel-name="channelName(item.channelId)"
              />
            </div>

            <Card
              v-else-if="showEmptyWaiting"
              class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center shadow-none"
            >
              <span class="flex size-10 items-center justify-center rounded-full bg-success/12 text-success-text">
                <CheckCircle2 class="size-5" aria-hidden="true" />
              </span>
              <p class="text-sm font-semibold text-foreground">Nothing is waiting for you.</p>
              <p class="text-xs text-muted-foreground">You're caught up across every active channel.</p>
            </Card>

            <Card
              v-else-if="showEmptyFiltered"
              class="flex flex-1 flex-wrap items-center justify-between gap-3 p-4 text-sm text-muted-foreground shadow-none"
            >
              <span>No items in this filter.</span>
              <Button type="button" variant="outline" size="sm" @click="queueFilter = 'all'">
                Show all ({{ waitingCount }})
              </Button>
            </Card>
          </section>

          <section class="flex min-w-0 flex-col gap-3 lg:col-span-4">
            <div class="flex min-h-8 items-center justify-between gap-2">
              <h2 class="text-lg font-bold leading-tight text-foreground">Your channels</h2>
              <RouterLink
                :to="{ name: 'channels-list' }"
                class="text-xs font-medium text-primary hover:underline"
              >
                View all
              </RouterLink>
            </div>

            <Card class="flex flex-1 flex-col justify-between gap-3 p-4 shadow-none sm:p-5">
              <div class="space-y-2.5">
                <button
                  v-for="entry in channelStats"
                  :key="entry.channel.id"
                  type="button"
                  class="w-full cursor-pointer rounded-lg border border-border p-3 text-left transition-colors hover:border-primary/60 hover:bg-muted/40"
                  @click="openChannel(entry.channel.id)"
                >
                  <div class="flex items-center gap-2.5">
                    <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-xs font-bold text-primary">
                      {{ entry.initials }}
                    </div>
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-sm font-semibold text-foreground">
                        {{ entry.channel.name }}
                      </div>
                      <div class="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          class="size-1.5 shrink-0 rounded-full"
                          :class="entry.channel.bibleStatus === 'approved' ? 'bg-success' : 'bg-warning'"
                          aria-hidden="true"
                        />
                        <span class="truncate">{{ bibleStatusLabel(entry.channel.bibleStatus) }}</span>
                      </div>
                    </div>
                  </div>

                  <div class="mt-3 grid grid-cols-3 gap-2 border-t border-border pt-2.5 text-center">
                    <div>
                      <div class="text-sm font-bold tabular-nums text-foreground">{{ entry.ideas }}</div>
                      <div class="text-xs text-muted-foreground">Ideas</div>
                    </div>
                    <div>
                      <div
                        class="text-sm font-bold tabular-nums"
                        :class="entry.reviews > 0 ? 'text-warning-text' : 'text-foreground'"
                      >
                        {{ entry.reviews }}
                      </div>
                      <div class="text-xs text-muted-foreground">Review</div>
                    </div>
                    <div>
                      <div class="text-sm font-bold tabular-nums text-foreground">
                        {{ formatNumber(entry.views) }}
                      </div>
                      <div class="text-xs text-muted-foreground">Views</div>
                    </div>
                  </div>
                </button>
              </div>

              <Button
                type="button"
                variant="outline"
                size="sm"
                class="w-full gap-1.5 border-dashed"
                @click="createChannelDialog = true"
              >
                <Tv class="size-3.5" aria-hidden="true" />
                Add channel
              </Button>
            </Card>
          </section>
        </div>

        <!-- Row 2: Production pipeline | Spend breakdown (flush top & bottom) -->
        <div class="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
          <Card class="flex h-full flex-col justify-between gap-4 p-4 shadow-none sm:p-5 lg:col-span-8">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 class="text-base font-bold text-foreground">Production pipeline</h2>
                <p class="text-xs text-muted-foreground">Current stage breakdown from your active work queue</p>
              </div>
              <span class="text-xs font-medium tabular-nums text-muted-foreground">
                {{ allWorkItems.length }} {{ allWorkItems.length === 1 ? 'item' : 'items' }}
              </span>
            </div>

            <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-6">
              <div
                v-for="stage in PIPELINE_STAGES"
                :key="stage.key"
                class="flex flex-col justify-between gap-2 rounded-lg border border-border bg-muted/40 p-3"
                :class="pipelineCounts[stage.key] > 0 ? 'opacity-100' : 'opacity-70'"
              >
                <div class="flex items-center justify-between gap-1">
                  <span class="text-xs font-medium text-muted-foreground">{{ stage.label }}</span>
                  <span
                    class="size-2 shrink-0 rounded-full"
                    :style="{ backgroundColor: stage.dotVar }"
                    aria-hidden="true"
                  />
                </div>
                <span class="text-lg font-bold tabular-nums text-foreground">
                  {{ pipelineCounts[stage.key] }}
                </span>
              </div>
            </div>
          </Card>

          <Card class="flex h-full flex-col justify-between gap-4 p-4 shadow-none sm:p-5 lg:col-span-4">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-base font-bold text-foreground">Spend breakdown</h2>
              <RouterLink
                :to="{ name: 'settings', query: { tab: 'usage' } }"
                class="text-xs font-medium text-primary hover:underline"
              >
                Details
              </RouterLink>
            </div>

            <div v-if="costBreakdown.length > 0" class="flex items-center gap-4">
              <div class="relative size-20 shrink-0">
                <svg viewBox="0 0 36 36" class="size-full -rotate-90" aria-hidden="true">
                  <circle cx="18" cy="18" r="14" fill="none" stroke="var(--border)" stroke-width="4" />
                  <circle
                    v-for="seg in costDonutSegments"
                    :key="seg.key"
                    cx="18"
                    cy="18"
                    r="14"
                    fill="none"
                    :stroke="seg.color"
                    stroke-width="4"
                    :stroke-dasharray="seg.dasharray"
                    :stroke-dashoffset="seg.dashoffset"
                  />
                </svg>
                <div class="absolute inset-0 flex items-center justify-center">
                  <span class="text-xs font-bold tabular-nums text-foreground">
                    {{ formatUsd(productionStore.costs?.totalUsd) }}
                  </span>
                </div>
              </div>

              <div class="min-w-0 flex-1 space-y-1.5">
                <div
                  v-for="entry in costBreakdown"
                  :key="entry.key"
                  class="flex items-center justify-between gap-2 text-xs"
                >
                  <span class="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <span
                      class="size-2 shrink-0 rounded-full"
                      :style="{ backgroundColor: entry.color }"
                      aria-hidden="true"
                    />
                    <span class="truncate">{{ entry.label }}</span>
                  </span>
                  <span class="shrink-0 font-medium tabular-nums text-foreground">
                    {{ formatUsd(entry.amount) }}
                  </span>
                </div>
              </div>
            </div>

            <p v-else class="text-xs text-muted-foreground">
              Total recorded spend is {{ formatUsd(productionStore.costs?.totalUsd) }}. Per-step breakdown appears as videos are generated.
            </p>
          </Card>
        </div>

        <!-- Row 3: In progress | Studio status (flush top & bottom) -->
        <div class="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
          <section class="flex min-w-0 flex-col gap-3 lg:col-span-8">
            <div class="flex min-h-7 items-center justify-between gap-2">
              <h2 class="text-lg font-bold leading-tight text-foreground">In progress ({{ workStore.inProgress.length }})</h2>
              <span v-if="workStore.inProgress.length > 0" class="text-xs text-muted-foreground">
                Auto-refreshing
              </span>
            </div>

            <div v-if="workStore.inProgress.length > 0" class="flex flex-1 flex-col gap-2.5">
              <WorkRow
                v-for="item in workStore.inProgress"
                :key="item.key"
                :item="item"
                :channel-name="channelName(item.channelId)"
              />
            </div>

            <Card
              v-else
              class="flex flex-1 items-center gap-3 border-dashed p-5 text-sm shadow-none"
            >
              <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <Sparkles class="size-4" aria-hidden="true" />
              </span>
              <div>
                <p class="font-medium text-foreground">Nothing in progress right now.</p>
                <p class="mt-0.5 text-xs text-muted-foreground">
                  Approve an idea above to start scriptwriting, voiceover, and rendering.
                </p>
              </div>
            </Card>
          </section>

          <section class="flex min-w-0 flex-col gap-3 lg:col-span-4">
            <div class="flex min-h-7 items-center">
              <h2 class="text-lg font-bold leading-tight text-foreground">Studio status</h2>
            </div>

            <Card class="flex flex-1 flex-col justify-center p-4 shadow-none sm:p-5">
              <ul class="space-y-2.5 text-xs">
                <li class="flex items-center justify-between gap-2">
                  <span class="text-muted-foreground">OpenRouter key</span>
                  <span
                    class="inline-flex items-center gap-1 font-medium"
                    :class="settingsStore.keyStatus.configured ? 'text-success-text' : 'text-warning-text'"
                  >
                    <span
                      class="size-1.5 rounded-full"
                      :class="settingsStore.keyStatus.configured ? 'bg-success' : 'bg-warning'"
                      aria-hidden="true"
                    />
                    {{ settingsStore.keyStatus.configured ? 'Connected' : 'Missing' }}
                  </span>
                </li>
                <li class="flex items-center justify-between gap-2">
                  <span class="text-muted-foreground">Active channels</span>
                  <span class="font-medium tabular-nums text-foreground">{{ channelsStore.channels.length }}</span>
                </li>
                <li class="flex items-center justify-between gap-2">
                  <span class="text-muted-foreground">YouTube</span>
                  <span class="font-medium tabular-nums text-foreground">Linked channels: {{ insightsStore.linkedCount }}</span>
                </li>
                <li class="flex items-center justify-between gap-2">
                  <span class="text-muted-foreground">Render polling</span>
                  <span class="font-medium text-foreground">
                    {{ workStore.inProgress.length > 0 ? 'Live (4s)' : 'Idle' }}
                  </span>
                </li>
              </ul>
            </Card>
          </section>
        </div>
      </div>
    </div>
  </template>

  <CreateChannelDialog v-model="createChannelDialog" @created="openChannel" />
</template>
