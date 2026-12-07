import { X } from "lucide-react";
import { Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import { m } from "../i18n.ts";

export interface DrawerProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Next to the title, e.g. "Mark all read". */
  action?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * A panel that slides in from the right over the page (notifications): the page stays where it
 * was underneath. Focus is trapped and returned, Escape and the scrim close it; the slide is
 * transform only, and it simply appears with reduced motion.
 */
export function Drawer({ isOpen, onOpenChange, title, action, children }: DrawerProps) {
  return (
    <ModalOverlay
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable
      className="drawer-overlay fixed inset-0 z-50 bg-scrim"
    >
      <Modal className="drawer fixed inset-y-0 right-0 flex w-full max-w-[420px] flex-col overflow-hidden border-hairline bg-surface-card shadow-dialog outline-hidden sm:inset-y-3 sm:right-3 sm:rounded-2xl sm:border">
        <Dialog className="flex h-full flex-col outline-hidden">
          <div className="flex items-center gap-3 px-5 pb-3 pt-[calc(var(--space-5)+env(safe-area-inset-top))]">
            <Heading slot="title" className="t-section-title flex-1">
              {title}
            </Heading>
            {action}
            <button
              type="button"
              slot="close"
              onClick={() => onOpenChange(false)}
              aria-label={m.drawer_close({ title })}
              className="flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(var(--space-6)+env(safe-area-inset-bottom))]">
            {children}
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
