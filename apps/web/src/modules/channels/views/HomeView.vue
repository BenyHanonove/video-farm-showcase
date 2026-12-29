<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { type RouteLocationRaw, useRouter } from 'vue-router'
import { Plus } from 'lucide-vue-next'
import { Alert } from '@ui/alert'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'
import { Card } from '@ui/card'
import { Progress } from '@ui/progress'
import CreateChannelDialog from '@channels/components/CreateChannelDialog.vue'
import WorkRow from '@channels/components/WorkRow.vue'
import { ChannelsStore } from '@channels/composables/channels.store'
import { WorkStore } from '@channels/composables/work.store'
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

const router = useRouter()
const channelsStore = ChannelsStore()
const workStore = WorkStore()
const settingsStore = SettingsStore()
const productionStore = ProductionStore()
const insightsStore = InsightsStore()
const appInit = useAppInitialization()

const createChannelDialog = ref(false)

const channelsLoaded = computed(() => !appInit.initializing.value && !channelsStore.loading)
const hasNoChannels = computed(() => channelsLoaded.value && channelsStore.channels.length === 0)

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

const waitingCount = computed(() => setupSteps.value.length + workStore.waiting.length)

const showEmptyWaiting = computed(
  () =>
    !workStore.error &&
    !workStore.loading &&
    setupSteps.value.length === 0 &&
    workStore.waiting.length === 0,
)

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
  <template v-if="hasNoChannels">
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
    <PageHeader title="Home" subtitle="What needs your attention right now" />

    <Progress v-if="workStore.loading" class="mb-4" />

    <section class="mb-8">
      <h2 class="mb-3 text-lg font-bold">Waiting for you ({{ waitingCount }})</h2>

      <Alert v-if="workStore.error" variant="destructive" class="mb-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span>{{ workStore.error }}</span>
          <Button type="button" size="sm" variant="outline" @click="load">Retry</Button>
        </div>
      </Alert>

      <div v-if="setupSteps.length > 0 || workStore.waiting.length > 0" class="flex flex-col gap-2">
        <Card
          v-for="step in setupSteps"
          :key="step.key"
          class="flex cursor-pointer items-center justify-between gap-3 p-3 shadow-none transition-colors hover:border-primary"
          @click="openStep(step.to)"
        >
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-base font-medium text-foreground">
                {{ step.title }}
              </span>
              <span v-if="step.subtitle" class="text-xs text-muted-foreground">
                {{ step.subtitle }}
              </span>
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <Badge variant="warning">Setup</Badge>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              @click.stop="openStep(step.to)"
            >
              Open
            </Button>
          </div>
        </Card>

        <WorkRow
          v-for="item in workStore.waiting"
          :key="item.key"
          :item="item"
          :channel-name="channelName(item.channelId)"
        />
      </div>

      <Card v-else-if="showEmptyWaiting" class="p-4 text-sm text-muted-foreground shadow-none">
        Nothing is waiting for you.
      </Card>
    </section>

    <section class="mb-6">
      <h2 class="mb-3 text-lg font-bold">In progress ({{ workStore.inProgress.length }})</h2>

      <div v-if="workStore.inProgress.length > 0" class="flex flex-col gap-2">
        <WorkRow
          v-for="item in workStore.inProgress"
          :key="item.key"
          :item="item"
          :channel-name="channelName(item.channelId)"
        />
      </div>
      <div v-else class="text-sm text-muted-foreground">
        Nothing in progress right now.
      </div>
    </section>

    <div class="text-sm text-muted-foreground">
      <RouterLink :to="{ name: 'settings', query: { tab: 'usage' } }" class="text-inherit underline">
        Spend: {{ formatUsd(productionStore.costs?.totalUsd) }}
      </RouterLink>
      <span> · Views (28 days): {{ formatNumber(insightsStore.totalViews) }}</span>
      <span> · Linked channels: {{ insightsStore.linkedCount }}</span>
    </div>
  </template>

  <CreateChannelDialog v-model="createChannelDialog" @created="openChannel" />
</template>
