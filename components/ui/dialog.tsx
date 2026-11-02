"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

/** Slot below the scrolling body; DialogFooter portals into it so buttons stay pinned to the popup bottom. */
const FooterSlot = React.createContext<HTMLDivElement | null>(null);

export function DialogContent({
  className,
  children,
  title,
  subtitle,
  width = "max-w-[720px]",
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { title: React.ReactNode; subtitle?: React.ReactNode; width?: string }) {
  const [slot, setSlot] = React.useState<HTMLDivElement | null>(null);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/45 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
      <DialogPrimitive.Content
        className={cn(
          "fixed left-1/2 top-[6vh] z-50 flex max-h-[88vh] w-[calc(100%-32px)] -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-card shadow-[0_12px_40px_rgba(0,0,0,0.18)] data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95",
          width,
          className,
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <DialogPrimitive.Title className="text-base font-semibold">{title}</DialogPrimitive.Title>
            {subtitle ? <DialogPrimitive.Description className="mt-0.5 text-xs text-muted">{subtitle}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          </div>
          <DialogPrimitive.Close aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-black/5 hover:text-ink">
            <X size={16} />
          </DialogPrimitive.Close>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">
          <FooterSlot.Provider value={slot}>{children}</FooterSlot.Provider>
        </div>
        <div ref={setSlot} className="shrink-0 empty:hidden" />
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  const slot = React.useContext(FooterSlot);
  const el = <div className={cn("flex flex-wrap items-center justify-end gap-2 border-t border-line bg-[#fafafa] px-6 py-3", className)} {...props} />;
  // first render has no slot yet (ref not attached) → nothing, so the footer never flashes inside the body
  return slot ? createPortal(el, slot) : null;
}
