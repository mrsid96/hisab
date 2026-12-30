import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  Check,
  CreditCard,
  Home,
  Inbox,
  PlusCircle,
  Sparkles,
  Wallet,
  X,
} from 'lucide-react';
import { hapticConfirm, hapticTap } from '../lib/haptics';
import { useBodyScrollLock } from '../lib/useBodyScrollLock';

type TabId = 'home' | 'accounts' | 'review' | 'settings';

interface Props {
  step: number;
  userName?: string;
  onStepChange: (nextStep: number, targetTab: TabId) => void;
  onFinish: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const TOUR_STEPS: Array<{
  tab: TabId;
  tabLabel: string;
  selector: string;
  preferPos: 'below' | 'above';
  title: string;
  body: string;
  icon: typeof Home;
}> = [
  {
    tab: 'home',
    tabLabel: 'Home',
    selector: 'home-runway',
    preferPos: 'below',
    title: 'Monthly Runway & Safe / Day',
    body: 'See remaining budget, daily Safe / Day allowance, and month-end forecast at a glance. Tap Sync SMS here anytime to scan today’s alerts.',
    icon: Home,
  },
  {
    tab: 'home',
    tabLabel: 'Home',
    selector: 'home-sources',
    preferPos: 'above',
    title: 'Spend by Source',
    body: 'Compare spending month-by-month across every bank account, credit card, and cash. Tap any row to view all transactions from that source.',
    icon: Wallet,
  },
  {
    tab: 'home',
    tabLabel: 'Home',
    selector: 'home-add-cash',
    preferPos: 'above',
    title: 'Log Cash & Offline Spends',
    body: 'Paid in cash or want to split an expense? Tap + Add right here anytime to record offline transactions that never produce an SMS.',
    icon: PlusCircle,
  },
  {
    tab: 'accounts',
    tabLabel: 'Vault',
    selector: 'vault-calendar',
    preferPos: 'below',
    title: 'Daily Spend Calendar & Splits',
    body: 'Every date displays that day’s exact total underneath. Tap any day to inspect transactions, then scroll below for Category Split and top repeat merchants.',
    icon: Calendar,
  },
  {
    tab: 'review',
    tabLabel: 'Review',
    selector: 'review-queue',
    preferPos: 'below',
    title: 'Bedtime SMS Check-In',
    body: 'Browse incoming alerts freely with < and >. Confirm expenses, mark Self Transfers or CC Bills so totals stay accurate, or rename payees once forever.',
    icon: Inbox,
  },
  {
    tab: 'settings',
    tabLabel: 'Settings',
    selector: 'settings-cards',
    preferPos: 'below',
    title: 'Cards, Merge & SMS Trainer',
    body: 'Expand Cards & Bank Accounts to rename labels, set soft card caps, or merge duplicate bank entries—plus teach custom SMS formats below.',
    icon: CreditCard,
  },
];

export function GuideTourModal({ step, userName, onStepChange, onFinish }: Props) {
  useBodyScrollLock(true);
  const safeStep = Math.min(Math.max(0, step), TOUR_STEPS.length - 1);
  const current = TOUR_STEPS[safeStep];
  const Icon = current.icon;
  const isLast = safeStep >= TOUR_STEPS.length - 1;

  const [rect, setRect] = useState<SpotlightRect | null>(null);

  const measureTarget = useCallback(() => {
    const el = document.querySelector(`[data-tour="${current.selector}"]`);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setRect({
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
    });
  }, [current.selector]);

  // Wait briefly after tab switch, scroll target into comfortable view, then lock spotlight rect
  useLayoutEffect(() => {
    let cancelled = false;
    const alignAndMeasure = () => {
      if (cancelled) return;
      const el = document.querySelector(`[data-tour="${current.selector}"]`);
      if (el) {
        const pre = el.getBoundingClientRect();
        const needsScroll = pre.top < 100 || pre.bottom > window.innerHeight - 110;
        if (needsScroll) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
      measureTarget();
    };

    const t1 = setTimeout(alignAndMeasure, 40);
    const t2 = setTimeout(() => {
      if (!cancelled) measureTarget();
    }, 280);
    const t3 = setTimeout(() => {
      if (!cancelled) measureTarget();
    }, 480);

    return () => {
      cancelled = true;
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
    };
  }, [current.selector, current.tab, measureTarget]);

  useEffect(() => {
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [measureTarget]);

  // Compute smart tooltip vertical placement & pointer arrow so card never covers target when possible
  const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
  const cardWidth = Math.min(vw - 24, 380);
  const cardLeft = Math.max(12, Math.round((vw - cardWidth) / 2));

  let placeBelow = current.preferPos === 'below';
  let cardStyle: { top?: number; bottom?: number; left: number; width: number } = {
    left: cardLeft,
    width: cardWidth,
    bottom: 84,
  };
  let showArrow: 'up' | 'down' | null = null;
  let arrowLeft = cardWidth / 2;

  if (rect) {
    const pad = 6;
    const spotlightTop = rect.top - pad;
    const spotlightBottom = rect.top + rect.height + pad;
    const spaceAbove = spotlightTop - 76;
    const spaceBelow = vh - 82 - spotlightBottom;

    if (current.preferPos === 'below') {
      placeBelow = spaceBelow >= 175 || spaceBelow >= spaceAbove;
    } else {
      placeBelow = !(spaceAbove >= 175 || spaceAbove >= spaceBelow);
    }

    const targetCenterX = rect.left + rect.width / 2;
    arrowLeft = Math.min(cardWidth - 26, Math.max(26, targetCenterX - cardLeft));

    if (placeBelow && spaceBelow >= 150) {
      cardStyle = {
        top: Math.min(vh - 205, Math.max(76, Math.round(spotlightBottom + 14))),
        left: cardLeft,
        width: cardWidth,
      };
      showArrow = 'up';
    } else if (!placeBelow && spaceAbove >= 150) {
      cardStyle = {
        bottom: Math.min(vh - 205, Math.max(82, Math.round(vh - spotlightTop + 14))),
        left: cardLeft,
        width: cardWidth,
      };
      showArrow = 'down';
    } else {
      // Very tall element: anchor cleanly right above bottom navigation bar
      cardStyle = {
        bottom: 84,
        left: cardLeft,
        width: cardWidth,
      };
      showArrow = null;
    }
  }

  return (
    <div className="fixed inset-0 z-50 pointer-events-auto">
      {/* Dimmed backdrop — closed only via close/finish buttons or system back */}
      <div className="fixed inset-0" aria-hidden="true" />

      {/* Exact Boink/Plump Spotlight Cutout Frame around Real Element */}
      {rect ? (
        <div
          aria-hidden="true"
          className="fixed pointer-events-none transition-all duration-200 ease-out rounded-2xl"
          style={{
            top: Math.max(4, rect.top - 6),
            left: Math.max(4, rect.left - 6),
            width: Math.min(vw - 8, rect.width + 12),
            height: rect.height + 12,
            border: '2.5px solid #E5C17B',
            boxShadow:
              '0 0 0 9999px rgba(8, 8, 12, 0.74), 0 0 28px rgba(229, 193, 123, 0.55)',
          }}
        />
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-[#08080c]/75 pointer-events-none"
        />
      )}

      {/* Positioned Visual Coachmark Card */}
      <div
        role="dialog"
        aria-label="App Guide"
        style={cardStyle}
        onClick={(e) => e.stopPropagation()}
        className="fixed z-10 cred-panel-sharp p-4 border-2 border-[var(--gold)]/80 shadow-[0_20px_50px_rgba(0,0,0,0.65)] animate-sheet space-y-2.5"
      >
        {showArrow === 'up' && (
          <div
            aria-hidden="true"
            style={{ left: arrowLeft - 7 }}
            className="absolute -top-2 w-3.5 h-3.5 rotate-45 bg-[var(--surface)] border-l-2 border-t-2 border-[var(--gold)]/80"
          />
        )}
        {showArrow === 'down' && (
          <div
            aria-hidden="true"
            style={{ left: arrowLeft - 7 }}
            className="absolute -bottom-2 w-3.5 h-3.5 rotate-45 bg-[var(--surface)] border-r-2 border-b-2 border-[var(--gold)]/80"
          />
        )}

        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[var(--gold-soft)] text-[var(--gold-text)] flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--gold-text)]">
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>
                  {safeStep + 1} / {TOUR_STEPS.length} · {current.tabLabel}
                </span>
              </div>
              <h3 className="font-display text-sm font-bold leading-snug mt-0.5 truncate">
                {safeStep === 0 && userName ? `${userName}: ${current.title}` : current.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void hapticTap();
              onFinish();
            }}
            className="p-1.5 rounded-lg text-[var(--text-faint)] hover:text-[var(--text)] shrink-0"
            aria-label="Close app guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-[var(--text-muted)] leading-relaxed">{current.body}</p>

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex items-center gap-1.5">
            {TOUR_STEPS.map((t, idx) => (
              <button
                key={`${t.tab}-${t.selector}`}
                type="button"
                onClick={() => {
                  void hapticTap();
                  onStepChange(idx, t.tab);
                }}
                className={`h-1.5 rounded-full transition-all ${
                  idx === safeStep ? 'w-5 bg-[var(--gold)]' : 'w-1.5 bg-[var(--border-strong)]'
                }`}
                aria-label={`Step ${idx + 1}`}
              />
            ))}
          </div>

          <div className="flex items-center gap-2">
            {safeStep > 0 && (
              <button
                type="button"
                onClick={() => {
                  void hapticTap();
                  const prev = safeStep - 1;
                  onStepChange(prev, TOUR_STEPS[prev].tab);
                }}
                className="px-3 py-1.5 rounded-xl bg-[var(--surface-tint)] text-xs font-semibold text-[var(--text-muted)]"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  void hapticConfirm();
                  onFinish();
                } else {
                  void hapticTap();
                  const next = safeStep + 1;
                  onStepChange(next, TOUR_STEPS[next].tab);
                }
              }}
              className="neopop-btn inline-flex items-center gap-1 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider"
            >
              {isLast ? (
                <>
                  Got It <Check className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Next <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
