'use client';

import * as React from 'react';
import { CircleHelp, X } from 'lucide-react';
import { HELP_CONTENT, type HelpTopicKey } from './help-content';
import { cn } from '@/lib/utils';

// Tombol tanda tanya (?) kecil samar per kartu/bagian. Ketuk untuk
// membuka bottom sheet dari bawah berisi penjelasan lengkap yang
// dulu memenuhi layar (pola UI bersih, tema hitam-emas ERA5758).
// Tutup: tombol Paham, klik latar, tombol X, atau Escape.
// Fokus masuk ke tombol Paham saat terbuka dan kembali ke tombol ?
// saat ditutup. Area sentuh tombol ? minimal 32px.
export function HelpTip({
  topic,
  className,
}: {
  topic: HelpTopicKey;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const pahamRef = React.useRef<HTMLButtonElement>(null);
  const content = HELP_CONTENT[topic];
  const titleId = React.useId();

  const close = React.useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  React.useEffect(() => {
    if (!open) return;
    pahamRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-help-tip={topic}
        aria-label={`Bantuan: ${content.title}`}
        title={`Bantuan: ${content.title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={cn(
          'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground/70 transition-colors hover:bg-amber-400/10 hover:text-amber-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60',
          className,
        )}
      >
        <CircleHelp className="h-4 w-4" aria-hidden="true" />
      </button>
      {open && (
          <div
            className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-4"
            onClick={close}
            data-help-sheet={topic}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby={titleId}
              className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-amber-400/30 bg-zinc-950 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-zinc-50 shadow-2xl sm:rounded-3xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-amber-400/40 sm:hidden" aria-hidden="true" />
              <div className="mb-3 flex items-start justify-between gap-3">
                <h2 id={titleId} className="text-lg font-bold text-amber-300">
                  {content.title}
                </h2>
                <button
                  type="button"
                  aria-label="Tutup bantuan"
                  title="Tutup"
                  onClick={close}
                  className="-mr-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <ul className="space-y-2.5 text-sm leading-relaxed text-zinc-200">
                {content.points.map((point) => (
                  <li key={point} className="flex items-start gap-2.5">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
              <button
                ref={pahamRef}
                type="button"
                onClick={close}
                className="mt-5 min-h-11 w-full rounded-xl bg-amber-400 px-4 py-2.5 font-semibold text-zinc-950 transition-colors hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
              >
                Paham
              </button>
            </div>
          </div>
        )}
    </>
  );
}
