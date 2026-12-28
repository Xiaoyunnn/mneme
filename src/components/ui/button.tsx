import type { ComponentProps } from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'
import { clsx } from 'clsx'

const variants = cva(
  'inline-flex items-center justify-center rounded-[11px] min-h-11 disabled:pointer-events-none disabled:opacity-60 focus-visible:outline-2',
  {
    variants: { variant: { default: 'primary', secondary: 'soft', ghost: 'text-primary' } },
    defaultVariants: { variant: 'default' },
  },
)
export function Button({
  className,
  variant,
  asChild = false,
  ...props
}: ComponentProps<'button'> & VariantProps<typeof variants> & { asChild?: boolean }) {
  const Component = asChild ? Slot : 'button'
  return (
    <Component
      data-slot="button"
      className={twMerge(clsx(variants({ variant }), className))}
      {...props}
    />
  )
}
