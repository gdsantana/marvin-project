"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "@/lib/utils"
import { useBackCloses } from "@/hooks/use-back-closes"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

type Safety = {
  actions: React.RefObject<DialogPrimitive.Root.Actions | null>
  edited: React.RefObject<boolean>
  asking: boolean
  setAsking: (asking: boolean) => void
}
const SafetyContext = React.createContext<Safety | null>(null)

function Dialog({ onOpenChange, ...props }: Omit<DialogPrimitive.Root.Props, "actionsRef">) {
  const actions = React.useRef<DialogPrimitive.Root.Actions>(null)
  const edited = React.useRef(false)
  const [asking, setAsking] = React.useState(false)
  const safety = React.useMemo(() => ({ actions, edited, asking, setAsking }), [asking])
  return (
    <SafetyContext value={safety}>
      <DialogPrimitive.Root
        data-slot="dialog"
        actionsRef={actions}
        onOpenChange={(open, details) => {
          // A tap outside or the system Back is easy to trigger by accident; the close buttons and Escape are not.
          if (!open && edited.current && ["outside-press", "imperative-action"].includes(details.reason)) {
            details.cancel()
            setAsking(true)
            return
          }
          onOpenChange?.(open, details)
        }}
        {...props}
      />
    </SafetyContext>
  )
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "fixed inset-0 isolate z-50 bg-overlay/70 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

const safeBottom = "max(1rem,env(safe-area-inset-bottom))"

/** On phones, a sheet at the bottom for short content, or the whole screen for forms ("full"). Centered from `sm` up. */
function DialogContent({
  className,
  bodyClassName,
  children,
  mobile = "sheet",
  confirmDiscard = true,
  showCloseButton = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  bodyClassName?: string
  mobile?: "sheet" | "full"
  /** Turn off when each change applies at once, so closing loses nothing. */
  confirmDiscard?: boolean
  showCloseButton?: boolean
}) {
  const safety = React.useContext(SafetyContext)!
  const popup = React.useRef<HTMLDivElement>(null)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        ref={popup}
        data-slot="dialog-content"
        onInput={() => { safety.edited.current = confirmDiscard }}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-t-xl bg-popover text-sm text-popover-foreground ring-1 ring-foreground/10 duration-200 outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 max-sm:data-open:slide-in-from-bottom-10 max-sm:data-closed:slide-out-to-bottom-10",
          "sm:inset-x-auto sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:w-full sm:max-w-sm sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl sm:duration-100 sm:data-open:zoom-in-95 sm:data-closed:zoom-out-95",
          mobile === "full" && "max-sm:top-0 max-sm:max-h-none max-sm:rounded-none max-sm:pt-[env(safe-area-inset-top)]",
          className
        )}
        {...props}
      >
        <DialogSafety popup={popup} />
        <div
          data-slot="dialog-body"
          style={{ "--dialog-bottom": safeBottom } as React.CSSProperties}
          className={cn("grid min-h-0 flex-auto content-start gap-4 overflow-y-auto overscroll-contain p-4 pb-(--dialog-bottom)", bodyClassName)}
        >
          {children}
        </div>
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className={cn("absolute top-1.5 right-2 z-20", mobile === "full" && "max-sm:top-[calc(env(safe-area-inset-top)+0.375rem)]")}
                size="icon"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Fechar</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogSafety({ popup }: { popup: React.RefObject<HTMLDivElement | null> }) {
  const { actions, edited, asking, setAsking } = React.useContext(SafetyContext)!
  const id = React.useId()
  useBackCloses(popup, React.useCallback(() => actions.current?.close(), [actions]))
  React.useEffect(() => () => {
    edited.current = false
    setAsking(false)
  }, [edited, setAsking])
  if (!asking) return null
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      className="absolute inset-x-0 bottom-0 z-30 grid gap-3 border-t bg-popover p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <p id={id} className="font-medium">Descartar o que você preencheu?</p>
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="destructive"
          onClick={() => {
            edited.current = false
            setAsking(false)
            actions.current?.close()
          }}
        >
          Descartar
        </Button>
        <Button type="button" autoFocus onClick={() => setAsking(false)}>Continuar editando</Button>
      </div>
    </div>
  )
}

/** The title stays visible while the rest of the dialog scrolls. */
function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn(
        "contents *:data-[slot=dialog-description]:-mt-3 *:data-[slot=dialog-title]:sticky *:data-[slot=dialog-title]:-top-4 *:data-[slot=dialog-title]:z-10 *:data-[slot=dialog-title]:-mx-4 *:data-[slot=dialog-title]:-mt-4 *:data-[slot=dialog-title]:bg-popover *:data-[slot=dialog-title]:py-5 *:data-[slot=dialog-title]:pr-14 *:data-[slot=dialog-title]:pl-4",
        className
      )}
      {...props}
    />
  )
}

/** Stays visible at the bottom of the dialog. The last button is the main action. */
function DialogFooter({
  className,
  children,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "sticky bottom-[calc(-1*var(--dialog-bottom))] z-10 -mx-4 mb-[calc(-1*var(--dialog-bottom))] flex flex-wrap gap-2 border-t bg-popover px-4 pt-3 pb-(--dialog-bottom) *:last:flex-1 sm:justify-end sm:*:last:flex-none",
        className
      )}
      {...props}
    >
      {children}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
