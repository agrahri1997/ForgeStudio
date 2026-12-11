/**
 * ForgeStudio UI primitives — thin, accessible wrappers over Radix UI.
 * Every control is functional; there are no decorative controls.
 */
import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as SelectPrimitive from '@radix-ui/react-select'
import * as SliderPrimitive from '@radix-ui/react-slider'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import * as ProgressPrimitive from '@radix-ui/react-progress'
import { Check, ChevronDown, X } from 'lucide-react'

/* --------------------------------- Button --------------------------------- */

export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'outline' | 'ghost' | 'danger'

export const Button = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; small?: boolean; iconOnly?: boolean }
>(({ variant = 'outline', small, iconOnly, className = '', ...props }, ref) => (
  <button
    ref={ref}
    className={`btn btn-${variant} ${small ? 'btn-sm' : ''} ${iconOnly ? 'btn-icon' : ''} ${className}`}
    {...props}
  />
))
Button.displayName = 'Button'

/* --------------------------------- Dialog ---------------------------------- */

export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  wide,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: React.ReactNode
  footer?: React.ReactNode
  wide?: boolean
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <DialogPrimitive.Content
          className={`fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-h-[calc(100vh-4rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border p-5 shadow-2xl ${
            wide ? 'max-w-3xl' : 'max-w-lg'
          }`}
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <DialogPrimitive.Title className="text-base font-semibold" style={{ color: 'var(--foreground)' }}>
                {title}
              </DialogPrimitive.Title>
              {description ? (
                <DialogPrimitive.Description className="mt-1 text-sm" style={{ color: 'var(--muted-foreground)' }}>
                  {description}
                </DialogPrimitive.Description>
              ) : null}
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" iconOnly aria-label="Close dialog">
                <X size={16} />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="min-h-0">{children}</div>
          {footer ? <div className="mt-4 flex justify-end gap-2">{footer}</div> : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/* --------------------------------- Select ---------------------------------- */

export function Select<T extends string>({
  value,
  onValueChange,
  options,
  ariaLabel,
  disabled,
}: {
  value: T
  onValueChange: (v: T) => void
  options: { value: T; label: string; disabled?: boolean }[]
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={(v) => onValueChange(v as T)} disabled={disabled}>
      <SelectPrimitive.Trigger
        className="input inline-flex items-center justify-between gap-2 text-left"
        aria-label={ariaLabel}
        style={{ width: 'auto', minWidth: '8rem' }}
      >
        <SelectPrimitive.Value />
        <SelectPrimitive.Icon>
          <ChevronDown size={14} />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-72 overflow-y-auto rounded-lg border p-1 shadow-lg"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
        >
          {options.map((o) => (
            <SelectPrimitive.Item
              key={o.value}
              value={o.value}
              disabled={o.disabled}
              className="flex cursor-pointer items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-[var(--surface-hover)]"
              style={{ color: 'var(--foreground)' }}
            >
              <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
              <SelectPrimitive.ItemIndicator>
                <Check size={14} />
              </SelectPrimitive.ItemIndicator>
            </SelectPrimitive.Item>
          ))}
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}

/* --------------------------------- Slider ---------------------------------- */

export function Slider({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  ariaLabel,
  disabled,
}: {
  value: number
  onValueChange: (v: number) => void
  min: number
  max: number
  step?: number
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <SliderPrimitive.Root
      className="relative flex h-5 w-full touch-none select-none items-center data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45"
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={(v) => onValueChange(v[0] ?? value)}
      disabled={disabled}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow rounded-full" style={{ background: 'var(--surface-muted)' }}>
        <SliderPrimitive.Range className="absolute h-full rounded-full" style={{ background: 'var(--secondary-strong)' }} />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={ariaLabel}
        className="block h-4 w-4 rounded-full border-2 shadow"
        style={{ background: 'var(--surface)', borderColor: 'var(--secondary-strong)' }}
      />
    </SliderPrimitive.Root>
  )
}

/* --------------------------------- Switch ---------------------------------- */

export function Switch({
  checked,
  onCheckedChange,
  ariaLabel,
  disabled,
}: {
  checked: boolean
  onCheckedChange: (v: boolean) => void
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={ariaLabel}
      className="relative h-5 w-9 shrink-0 rounded-full transition-colors"
      style={{ background: checked ? 'var(--secondary-strong)' : 'var(--surface-muted)', border: '1px solid var(--border-strong)' }}
    >
      <SwitchPrimitive.Thumb
        className="block h-3.5 w-3.5 rounded-full shadow transition-transform translate-x-[3px] data-[state=checked]:translate-x-[19px]"
        style={{ background: checked ? 'var(--secondary-foreground)' : 'var(--muted-foreground)' }}
      />
    </SwitchPrimitive.Root>
  )
}

/* ---------------------------------- Tabs ----------------------------------- */

export function Tabs({
  value,
  onValueChange,
  items,
  children,
  ariaLabel,
}: {
  value: string
  onValueChange: (v: string) => void
  items: { value: string; label: string }[]
  children: React.ReactNode
  ariaLabel: string
}) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={onValueChange}>
      <TabsPrimitive.List
        aria-label={ariaLabel}
        className="mb-3 flex gap-1 rounded-lg border p-1"
        style={{ borderColor: 'var(--border)', background: 'var(--surface-muted)' }}
      >
        {items.map((t) => (
          <TabsPrimitive.Trigger
            key={t.value}
            value={t.value}
            className="flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors data-[state=active]:shadow-sm"
            style={{ color: 'var(--muted-foreground)' }}
            data-state={value === t.value ? 'active' : 'inactive'}
            onClick={() => onValueChange(t.value)}
          >
            {t.label}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {children}
    </TabsPrimitive.Root>
  )
}

/* -------------------------------- Tooltip ---------------------------------- */

export function TooltipRoot({ children }: { children: React.ReactNode }) {
  return <TooltipPrimitive.Provider delayDuration={400}>{children}</TooltipPrimitive.Provider>
}

export function Tooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          sideOffset={6}
          className="z-50 rounded-md border px-2 py-1 text-xs shadow-md"
          style={{ background: 'var(--surface)', borderColor: 'var(--border)', color: 'var(--foreground)' }}
        >
          {label}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

/* -------------------------------- Progress --------------------------------- */

export function Progress({ value, ariaLabel }: { value: number; ariaLabel: string }) {
  return (
    <ProgressPrimitive.Root
      value={Math.max(0, Math.min(100, value * 100))}
      aria-label={ariaLabel}
      className="progress-track relative w-full overflow-hidden"
    >
      <ProgressPrimitive.Indicator className="progress-fill" style={{ width: `${Math.max(0, Math.min(100, value * 100))}%` }} />
    </ProgressPrimitive.Root>
  )
}

/* ------------------------------ Form helpers ------------------------------- */

export function Field({
  label,
  hint,
  children,
  htmlFor,
}: {
  label: string
  hint?: string
  children: React.ReactNode
  htmlFor?: string
}) {
  return (
    <div className="mb-3">
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint ? <p className="hint mt-1">{hint}</p> : null}
    </div>
  )
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  message,
  confirmLabel,
  onConfirm,
  danger,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => void
  danger?: boolean
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => {
              onConfirm()
              onOpenChange(false)
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm" style={{ color: 'var(--foreground)' }}>
        {message}
      </p>
    </Dialog>
  )
}

/* --------------------------- ForgeSocial CTA Card ------------------------- */

export function ForgeSocialCallout() {
  return (
    <a
      href="https://www.forgegrowai.com/"
      target="_blank"
      rel="noopener noreferrer"
      className="panel mt-3 flex items-center justify-between gap-3 p-3 text-left transition-colors hover:border-[var(--accent)]"
      style={{ textDecoration: 'none' }}
    >
      <div className="min-w-0">
        <p className="text-xs font-semibold" style={{ color: 'var(--foreground)' }}>
          Ready to schedule &amp; publish?
        </p>
        <p className="text-xs" style={{ color: 'var(--muted-foreground)' }}>
          Cross-post to Reels, Shorts, LinkedIn &amp; X with{' '}
          <span className="font-semibold" style={{ color: 'var(--accent-strong)' }}>
            ForgeSocial
          </span>
        </p>
      </div>
      <span className="shrink-0 text-xs font-semibold" style={{ color: 'var(--accent-strong)' }} aria-hidden>
        →
      </span>
    </a>
  )
}

/* --------------------------- Mobile Bottom Sheet ------------------------- */

export function MobileBottomSheet({
  open,
  onOpenChange,
  title,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: React.ReactNode
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/45" />
        <DialogPrimitive.Content
          className="glass-dock fixed inset-x-0 bottom-0 z-50 flex max-h-[75dvh] flex-col rounded-t-xl border-t shadow-lg outline-none"
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flex justify-center pt-2.5 pb-1" aria-hidden>
            <span className="h-1 w-10 rounded-full" style={{ background: 'var(--border-strong)' }} />
          </div>
          <div className="flex items-center justify-between border-b px-4 pb-2.5" style={{ borderColor: 'var(--border)' }}>
            <DialogPrimitive.Title className="text-sm font-semibold" style={{ color: 'var(--heading)' }}>
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" iconOnly aria-label={`Close ${title}`}>
                <X size={16} />
              </Button>
            </DialogPrimitive.Close>
          </div>
          <div className="safe-bottom min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-4">
            {children}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
