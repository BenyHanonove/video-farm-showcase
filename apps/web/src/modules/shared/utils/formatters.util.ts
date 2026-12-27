// Format epoch milliseconds (or ISO string) into a readable local date-time string
export function formatDateTime(value?: number | string | null): string {
  if (value === undefined || value === null || value === '') return '—'
  const date = typeof value === 'number' ? new Date(value) : new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

// Format USD cost with sensible precision for micro-costs
export function formatUsd(value?: number | null): string {
  if (value === undefined || value === null) return '$0.00'
  if (value > 0 && value < 0.01) return `$${value.toFixed(4)}`
  return `$${value.toFixed(2)}`
}

// Format integer counts with locale separators
export function formatNumber(value?: number | null): string {
  if (value === undefined || value === null) return '0'
  return value.toLocaleString('en-US')
}

// Format duration in seconds to M:SS
export function formatDuration(seconds?: number | null): string {
  if (seconds === undefined || seconds === null) return '—'
  const total = Math.max(0, Math.round(seconds))
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

// Format percentage value (handles both 0..100 and decimal inputs cleanly)
export function formatPercent(value?: number | null): string {
  if (value === undefined || value === null) return '0%'
  return `${value.toFixed(1)}%`
}
