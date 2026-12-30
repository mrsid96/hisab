import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, X } from 'lucide-react';
import { hapticTap } from '../lib/haptics';
import { useModalBackHandler } from '../lib/modalBackStack';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';

export interface SelectOption {
  value: string;
  label: string;
  sub?: string;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  sheetTitle?: string;
  className?: string;
}

export function CustomSelect({
  value,
  onChange,
  options,
  placeholder = 'Select option',
  sheetTitle = 'Choose Option',
  className = 'px-3 py-2.5 text-xs',
}: Props) {
  const [open, setOpen] = useState(false);
  useBodyScrollLock(open);
  useModalBackHandler(open, () => setOpen(false));

  const active = options.find((o) => o.value === value);

  const sheet = open
    ? createPortal(
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-xs sm:items-center pt-12">
          <div className="cred-panel-sharp w-full max-w-lg max-h-[78dvh] overflow-hidden flex flex-col rounded-b-none sm:rounded-b-[20px] safe-bottom animate-sheet">
            <div className="px-5 pt-4 pb-3 border-b border-[var(--border)] flex items-center justify-between gap-2 shrink-0">
              <div className="eyebrow">{sheetTitle}</div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-full bg-[var(--surface-tint)] text-[var(--text-muted)]"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto divide-y divide-[var(--border)]">
              {options.map((opt) => {
                const selected = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      void hapticTap();
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left transition ${
                      selected
                        ? 'bg-[var(--gold-soft)]/50 text-[var(--gold-text)]'
                        : 'hover:bg-[var(--surface-tint)]/60'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{opt.label}</div>
                      {opt.sub && (
                        <div className="font-mono-card text-[11px] text-[var(--text-faint)] truncate mt-0.5">
                          {opt.sub}
                        </div>
                      )}
                    </div>
                    {selected && <Check className="w-4 h-4 text-[var(--gold)] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          void hapticTap();
          setOpen(true);
        }}
        className={`hisab-input w-full min-w-0 flex items-center justify-between gap-2 text-left ${className}`}
      >
        <span className={`truncate ${active ? 'text-[var(--text)]' : 'text-[var(--text-faint)]'}`}>
          {active ? active.label : placeholder}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-[var(--text-faint)] shrink-0" />
      </button>

      {sheet}
    </>
  );
}
