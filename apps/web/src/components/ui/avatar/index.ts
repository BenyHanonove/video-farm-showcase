import { cva, type VariantProps } from 'class-variance-authority'

export { default as Avatar } from './Avatar.vue'
export { default as AvatarImage } from './AvatarImage.vue'
export { default as AvatarFallback } from './AvatarFallback.vue'

export const avatarVariants = cva(
  'inline-flex shrink-0 select-none items-center justify-center overflow-hidden bg-muted font-normal text-foreground',
  {
    variants: {
      size: {
        sm: 'h-8 w-8 text-xs',
        base: 'h-10 w-10 text-sm',
        lg: 'h-14 w-14 text-lg',
      },
      shape: {
        circle: 'rounded-full',
        square: 'rounded-lg',
      },
    },
    defaultVariants: {
      size: 'base',
      shape: 'circle',
    },
  },
)

export type AvatarVariants = VariantProps<typeof avatarVariants>
