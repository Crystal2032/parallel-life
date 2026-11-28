import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface DrawerProps {
  open: boolean;
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
}

export function Drawer({ open, title, eyebrow, onClose, children }: DrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div className="drawer-root">
      <button className="scrim" type="button" aria-label="关闭弹层" onClick={onClose} />
      <section className="drawer" role="dialog" aria-modal="true" aria-label={title}>
        <header className="drawer__head">
          <div>
            {eyebrow && <p className="drawer__eyebrow">{eyebrow}</p>}
            <h2 className="drawer__title">{title}</h2>
          </div>
          <button className="drawer__close" type="button" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </header>
        <div className="drawer__body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
