import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'
import { clsx } from 'clsx'
import type { ComponentProps } from 'react'
const variants = cva(
  'btn inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors disabled:opacity-45 disabled:cursor-not-allowed',
  {
    variants: {
      variant: { primary: 'primary', secondary: 'secondary', ghost: 'ghost', danger: 'danger' },
    },
    defaultVariants: { variant: 'secondary' },
  },
)
export function Button({
  asChild,
  variant,
  className,
  ...props
}: ComponentProps<'button'> & VariantProps<typeof variants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : 'button'
  return <Comp className={twMerge(clsx(variants({ variant }), className))} {...props} />
}
