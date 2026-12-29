import { cva, type VariantProps } from 'class-variance-authority'

export { default as Badge } from './Badge.vue'

export const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2',
  {
    variants: {
      variant: {
        default: 'border-primary/25 bg-primary/15 text-primary',
        secondary: 'border-secondary/25 bg-secondary/15 text-secondary',
        success: 'border-success/25 bg-success/15 text-success',
        warning: 'border-warning/25 bg-warning/15 text-warning',
        info: 'border-info/25 bg-info/15 text-info',
        destructive: 'border-destructive/25 bg-destructive/15 text-destructive',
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
