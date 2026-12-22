import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconButton } from './IconButton';

interface DialogProps {
  title: string;
  onClose: () => void;
  /** While true (an upload in progress), Escape and the scrim don't close it. */
  busy?: boolean;
  children: ReactNode;
}

/** A form over the page. It is the browser's modal dialog, so focus stays
 * inside and goes back to the button that opened it. */
export function Dialog({ title, onClose, busy = false, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="os-dialog"
      aria-labelledby={titleId}
      onCancel={(e) => {
        // Only this dialog's own cancel: a file picker's bubbles up too.
        if (e.target !== ref.current) return;
        e.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(e) => {
        if (e.target !== ref.current || busy) return;
        const box = ref.current.getBoundingClientRect();
        const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
        if (!inside) onClose();
      }}
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id={titleId} className="os-heading m-0">
          {title}
        </h2>
        <IconButton label="Close" onClick={onClose} disabled={busy} className="-mr-2">
          <X size={18} strokeWidth={1.75} aria-hidden="true" />
        </IconButton>
      </div>
      {children}
    </dialog>
  );
}
