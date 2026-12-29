import { cva, type VariantProps } from 'class-variance-authority'

export { default as Badge } from './Badge.vue'

export const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'border-primary/25 bg-primary/15 text-primary',
        secondary: 'border-secondary/25 bg-secondary/15 text-secondary',
        success: 'border-success/35 bg-success/12 text-success-text',
        warning: 'border-warning/40 bg-warning/12 text-warning-text',
        info: 'border-info/35 bg-info/12 text-info-text',
        destructive: 'border-destructive/35 bg-destructive/12 text-destructive-text',
        muted: 'border-border bg-muted text-muted-foreground',
        outline: 'border-border bg-transparent text-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
)

export type BadgeVariants = VariantProps<typeof badgeVariants>
