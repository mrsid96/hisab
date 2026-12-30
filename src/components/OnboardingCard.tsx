import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  CreditCard,
  Download,
  LayoutGrid,
  Lock,
  MessageSquareText,
  Moon,
  PieChart,
  Receipt,
  ShieldCheck,
  Smartphone,
  Sparkles,
  User,
} from 'lucide-react';
import { hapticConfirm, hapticTap } from '../lib/haptics';
import { formatTime } from '../lib/notifications';

interface Props {
  step: 0 | 1 | 2 | 3;
  onStepChange: (step: 0 | 1 | 2 | 3) => void;
  initialUserName?: string;
  initialIncome?: number;
  initialSalaryDay?: number;
  initialBudget: number;
  initialHour: number;
  initialMinute: number;
  scanning: boolean;
  onComplete: (payload: {
    userName: string;
    monthlyIncome: number;
    salaryDay: number;
    monthlyBudget: number;
    bedtimeHour: number;
    bedtimeMinute: number;
    scanNow: boolean;
  }) => Promise<void>;
}

const BUDGET_PRESETS = [20000, 35000, 50000, 75000];
const SALARY_DAY_PRESETS = [
  { label: '1st', day: 1 },
  { label: '5th', day: 5 },
  { label: '7th', day: 7 },
  { label: 'Last', day: 30 },
];

export function OnboardingCard({
  step,
  onStepChange,
  initialUserName = '',
  initialIncome = 0,
  initialSalaryDay = 1,
  initialBudget,
  initialHour,
  initialMinute,
  scanning,
  onComplete,
}: Props) {
  const isNativeOrPwa =
    Capacitor.isNativePlatform() ||
    (typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        Boolean((window.navigator as { standalone?: boolean }).standalone)));
  const [userName, setUserName] = useState(initialUserName);
  const [monthlyIncome, setMonthlyIncome] = useState(initialIncome > 0 ? String(initialIncome) : '');
  const [salaryDay, setSalaryDay] = useState(initialSalaryDay);
  const [budget, setBudget] = useState(String(initialBudget));
  const [timeStr, setTimeStr] = useState(
    `${String(initialHour).padStart(2, '0')}:${String(initialMinute).padStart(2, '0')}`,
  );

  const parsedBudget = Math.max(1000, Number.parseInt(budget, 10) || initialBudget);
  const parsedIncome = Math.max(0, Number.parseInt(monthlyIncome, 10) || 0);
  const [hStr, mStr] = timeStr.split(':');
  const hour = Math.min(23, Math.max(0, Number.parseInt(hStr || '22', 10)));
  const minute = Math.min(59, Math.max(0, Number.parseInt(mStr || '30', 10)));

  const submit = (scanNow: boolean) => {
    void hapticConfirm();
    void onComplete({
      userName: userName.trim(),
      monthlyIncome: parsedIncome,
      salaryDay,
      monthlyBudget: parsedBudget,
      bedtimeHour: hour,
      bedtimeMinute: minute,
      scanNow,
    });
  };

  const DESKTOP_FEATURES = [
    {
      icon: MessageSquareText,
      title: 'Auto SMS & Duplicate Guard',
      desc: 'Parses HDFC, ICICI, SBI, Axis, Kotak, IDFC, Amex & UPI alerts locally and merges bank + GPay/PhonePe duplicates by UTR.',
      tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/25',
    },
    {
      icon: CreditCard,
      title: 'Daily Runway & Safe / Day',
      desc: 'Live monthly cap tracking, daily safe-to-spend allowance, per-card limits, and projected month-end pace.',
      tone: 'text-[#F2D79C] bg-[#E5C17B]/15 border-[#E5C17B]/30',
    },
    {
      icon: Moon,
      title: '15-Second Bedtime Review',
      desc: 'A quiet nightly ping lets you confirm today’s spends, mark self-transfers, link refunds, and teach merchant names.',
      tone: 'text-sky-300 bg-sky-500/15 border-sky-400/25',
    },
    {
      icon: PieChart,
      title: 'Vault Calendar & Splits',
      desc: 'Interactive monthly spend calendar, category breakdown, repeat merchants, and custom SMS Format Lab.',
      tone: 'text-[#F2D79C] bg-[#E5C17B]/15 border-[#E5C17B]/30',
    },
    {
      icon: Receipt,
      title: 'CC Bills & Loan EMIs',
      desc: 'Automatically separates credit card statement reminders and loan EMI alerts from regular monthly expenses.',
      tone: 'text-rose-300 bg-rose-500/15 border-rose-400/25',
    },
    {
      icon: LayoutGrid,
      title: '1×1 to 4×2 Home Widgets',
      desc: 'CRED-inspired dark Android widgets keep your Runway, Safe/Day, Today spend, and Est. End on your home screen.',
      tone: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/25',
    },
  ];

  return (
    <div className="min-h-[100dvh] w-full bg-[#09090D] text-[#F6F5F0] flex justify-center">
      {/* Desktop Hero Selling Page (non-mobile, non-PWA browsers on step 0) */}
      {!isNativeOrPwa && step === 0 && (
        <main className="hidden md:block w-full max-w-6xl mx-auto px-8 py-10 space-y-14">
          {/* Desktop Navbar */}
          <header className="flex items-center justify-between border-b border-white/10 pb-5">
            <div className="flex items-center gap-3">
              <img
                src="/app-icon.png"
                alt="Hisab emblem"
                className="w-10 h-10 rounded-xl object-cover border border-[#E5C17B]/40"
              />
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-display text-lg font-bold tracking-[0.16em]">HISAB</span>
                  <span className="w-1.5 h-1.5 rounded-full bg-[#E5C17B]" />
                </div>
                <p className="text-[11px] uppercase tracking-[0.14em] text-[#9898A6]">
                  On-Device SMS &amp; Card Vault
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-950/75 border border-emerald-400/30 text-[11px] font-bold uppercase tracking-[0.08em] text-emerald-300">
                <Lock className="w-3.5 h-3.5" />
                100% Offline Only
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1C1610] border border-[#E5C17B]/35 text-[11px] font-bold uppercase tracking-[0.08em] text-[#F2D79C]">
                <Smartphone className="w-3.5 h-3.5" />
                Android Mobile App
              </span>
            </div>
          </header>

          {/* Hero Split */}
          <section className="grid grid-cols-12 gap-10 items-center">
            <div className="col-span-7 space-y-6">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-medium text-[#D6D3CB]">
                <ShieldCheck className="w-4 h-4 text-[#E5C17B]" />
                Zero cloud servers · Zero bank logins · Your data never leaves your phone
              </div>

              <h1 className="font-display text-5xl font-bold leading-[1.08] tracking-tight text-[#F6F5F0]">
                Track every rupee.
                <br />
                <span className="text-[#E5C17B]">Own every byte.</span>
              </h1>

              <p className="text-base text-[#B6B5C2] leading-relaxed max-w-xl">
                Hisab turns your Android bank &amp; UPI SMS alerts into a quiet, CRED-inspired personal ledger — complete with duplicate protection, credit card &amp; EMI tracking, home screen widgets, and a 15-second bedtime review.
              </p>

              {/* Mobile-Required Callout Card */}
              <div className="rounded-2xl bg-[#13131A] border border-[#E5C17B]/35 p-5 space-y-3 shadow-[0_12px_40px_rgba(0,0,0,0.45)]">
                <div className="flex items-start gap-3.5">
                  <div className="w-10 h-10 rounded-xl bg-[#E5C17B]/15 border border-[#E5C17B]/35 text-[#F2D79C] flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h2 className="font-display text-base font-bold text-[#F6F5F0]">
                      Open Hisab on your phone to get started
                    </h2>
                    <p className="text-xs text-[#A2A2B0] leading-relaxed">
                      Install on <strong className="text-[#F6F5F0]">Android</strong> for automatic on-device SMS parsing &amp; home widgets, or add to your <strong className="text-[#F6F5F0]">iPhone Home Screen (PWA)</strong> for fast manual entry with nightly bedtime reminders.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/10">
                  <div className="flex items-center gap-4 text-[11px] text-[#9898A6]">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      Android 8+
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Download className="w-3.5 h-3.5 text-[#E5C17B]" />
                      One-tap CSV Backup
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <a
                      href="/hisab.apk"
                      download="hisab.apk"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#E5C17B] hover:bg-[#F2D79C] text-[#0B0B0E] text-xs font-bold uppercase tracking-wider transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Android APK
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        void hapticTap();
                        onStepChange(1);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-semibold text-[#E5C17B] transition"
                    >
                      Preview browser demo
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Phone Preview */}
            <div className="col-span-5 flex justify-center">
              <div className="relative w-[300px] h-[560px] rounded-[36px] border-[6px] border-[#262630] bg-[#0B0B0F] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.75)] flex flex-col justify-between p-5"
                style={{
                  backgroundImage:
                    "linear-gradient(180deg, rgba(9,9,13,0.45) 0%, rgba(9,9,13,0.12) 45%, rgba(9,9,13,0.92) 88%, #09090D 100%), url('/welcome-bg.jpg')",
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }}
              >
                <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-950/80 border border-emerald-400/30 text-emerald-300">
                    Offline
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-[#1C1610]/85 border border-[#E5C17B]/35 text-[#F2D79C]">
                    On-Device
                  </span>
                </div>

                <div className="space-y-3">
                  <div className="rounded-2xl bg-[#121218]/85 backdrop-blur-md border border-white/12 p-3.5 space-y-1">
                    <div className="text-[10px] uppercase tracking-[0.14em] text-[#9898A6]">
                      Monthly Runway
                    </div>
                    <div className="font-display text-2xl font-bold text-[#F6F5F0] tabular-nums">
                      ₹21,412 <span className="text-xs font-normal text-emerald-300">safe / day ₹973</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-xl bg-[#121218]/85 border border-white/10 p-2.5">
                      <div className="text-[#9898A6] text-[10px]">Bedtime Ping</div>
                      <div className="font-semibold text-[#F2D79C] mt-0.5">10:30 PM</div>
                    </div>
                    <div className="rounded-xl bg-[#121218]/85 border border-white/10 p-2.5">
                      <div className="text-[#9898A6] text-[10px]">Duplicate Guard</div>
                      <div className="font-semibold text-emerald-300 mt-0.5">UTR Matched</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Feature Grid */}
          <section className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold tracking-tight">
                Built for calm, accurate personal finance
              </h2>
              <span className="text-xs text-[#9898A6]">
                Deterministic · Auditable · Private
              </span>
            </div>

            <div className="grid grid-cols-3 gap-4">
              {DESKTOP_FEATURES.map((f) => {
                const Icon = f.icon;
                return (
                  <div
                    key={f.title}
                    className="rounded-2xl bg-[#13131A] border border-white/10 p-5 space-y-2.5"
                  >
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center ${f.tone}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <h3 className="font-display text-sm font-bold text-[#F6F5F0]">{f.title}</h3>
                    <p className="text-xs text-[#A2A2B0] leading-relaxed">{f.desc}</p>
                  </div>
                );
              })}
            </div>
          </section>

          <footer className="border-t border-white/10 pt-6 flex items-center justify-between text-xs text-[#8A8A98]">
            <span>Hisab · 100% On-Device Personal Ledger</span>
            <a
              href="/privacy.html"
              className="text-[#E5C17B] hover:underline font-semibold"
            >
              Privacy Policy
            </a>
          </footer>
        </main>
      )}

      {/* Full-bleed 9:16 Native App Welcome Poster (Mobile / Native Android / iOS PWA, and Steps 1-3) */}
      <section
        aria-label="Welcome to Hisab"
        className={`${!isNativeOrPwa && step === 0 ? 'md:hidden ' : ''}relative w-full max-w-[480px] min-h-[100dvh] flex flex-col justify-between overflow-x-hidden overflow-y-auto`}
        style={{
          backgroundColor: '#09090D',
          backgroundImage:
            "linear-gradient(180deg, rgba(9,9,13,0.52) 0%, rgba(9,9,13,0.08) 32%, rgba(9,9,13,0.12) 60%, rgba(9,9,13,0.88) 84%, #09090D 100%), url('/welcome-bg.jpg')",
          backgroundSize: 'cover',
          backgroundPosition: 'center center',
          backgroundRepeat: 'no-repeat',
        }}
      >
        {/* Top App Privacy Pills Bar (or Desktop Demo Exit Banner on md+ steps 1-3) */}
        {!isNativeOrPwa && step > 0 ? (
          <>
            <div className="hidden md:flex safe-top pt-3 px-4 items-center justify-between gap-2 z-10">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1C1610]/85 border border-[#E5C17B]/35 backdrop-blur-md text-[10px] font-bold uppercase tracking-[0.08em] text-[#F2D79C]">
                Desktop Browser Demo
              </span>
              <button
                type="button"
                onClick={() => {
                  void hapticTap();
                  onStepChange(0);
                }}
                className="px-3 py-1.5 rounded-full bg-[#E5C17B] text-[#0B0B0E] text-[10px] font-bold uppercase tracking-[0.08em] shadow-lg"
              >
                Exit Demo
              </button>
            </div>
            <div className="md:hidden safe-top pt-3 px-4 flex items-center justify-between gap-2 z-10">
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-950/75 border border-emerald-400/30 backdrop-blur-md text-[10px] font-bold uppercase tracking-[0.1em] text-emerald-300 shadow-lg">
                <Lock className="w-3 h-3" />
                100% Offline Only
              </span>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1C1610]/75 border border-[#E5C17B]/35 backdrop-blur-md text-[10px] font-bold uppercase tracking-[0.08em] text-[#F2D79C] shadow-lg">
                <ShieldCheck className="w-3 h-3" />
                Data Is Truly Yours
              </span>
            </div>
          </>
        ) : (
          <div className="safe-top pt-3 px-4 flex items-center justify-between gap-2 z-10">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-950/75 border border-emerald-400/30 backdrop-blur-md text-[10px] font-bold uppercase tracking-[0.1em] text-emerald-300 shadow-lg">
              <Lock className="w-3 h-3" />
              100% Offline Only
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1C1610]/75 border border-[#E5C17B]/35 backdrop-blur-md text-[10px] font-bold uppercase tracking-[0.08em] text-[#F2D79C] shadow-lg">
              <ShieldCheck className="w-3 h-3" />
              Data Is Truly Yours
            </span>
          </div>
        )}

        {/* Upper Brand Lockup — keeps middle artwork unobstructed */}
        <div className="px-6 pt-4 pb-2 flex flex-col items-center text-center z-10">
          <div className="p-0.5 rounded-[20px] bg-gradient-to-b from-[#E5C17B]/45 to-transparent shadow-[0_12px_36px_rgba(229,193,123,0.22)]">
            <img
              src="/app-icon.png"
              alt="Hisab app emblem"
              className="w-14 h-14 rounded-[18px] object-cover"
            />
          </div>
          <div className="flex items-center gap-1.5 mt-3">
            <h1 className="font-display text-[32px] font-bold tracking-[0.16em] leading-none text-[#F6F5F0] drop-shadow-[0_4px_16px_rgba(0,0,0,0.9)]">
              HISAB
            </h1>
            <span className="w-2 h-2 rounded-full bg-[#E5C17B] shadow-[0_0_12px_#E5C17B]" />
          </div>
          <p className="mt-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase text-[#C9C6BE] drop-shadow-[0_2px_8px_rgba(0,0,0,0.9)]">
            On-Device SMS &amp; Card Vault
          </p>
        </div>

        {/* Breathing Window showcasing the 3D Rupee Shield + Titanium Card */}
        {step === 0 && <div className="flex-1 min-h-[195px]" aria-hidden="true" />}

        {/* Step 0: Native Full-Bleed App Bottom Deck & Hero CTA */}
        {step === 0 && (
          <div className="px-4 pb-7 safe-bottom space-y-4 z-10 animate-sheet">
            {/* Boink-style 3-Tile Translucent Stat/Feature Deck */}
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-2xl bg-[#121218]/78 backdrop-blur-md border border-white/12 px-2.5 py-2.5 text-center shadow-[0_6px_0_rgba(0,0,0,0.42)]">
                <div className="w-7 h-7 mx-auto mb-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/25 text-emerald-300 flex items-center justify-center">
                  <MessageSquareText className="w-3.5 h-3.5" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#F2D79C]">
                  Auto SMS
                </div>
                <div className="text-[10px] text-[#A2A2B0] leading-tight mt-0.5">
                  UPI &amp; cards
                </div>
              </div>

              <div className="rounded-2xl bg-[#121218]/78 backdrop-blur-md border border-white/12 px-2.5 py-2.5 text-center shadow-[0_6px_0_rgba(0,0,0,0.42)]">
                <div className="w-7 h-7 mx-auto mb-1.5 rounded-lg bg-[#E5C17B]/15 border border-[#E5C17B]/30 text-[#F2D79C] flex items-center justify-center">
                  <CreditCard className="w-3.5 h-3.5" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#F2D79C]">
                  Source Caps
                </div>
                <div className="text-[10px] text-[#A2A2B0] leading-tight mt-0.5">
                  Bank by bank
                </div>
              </div>

              <div className="rounded-2xl bg-[#121218]/78 backdrop-blur-md border border-white/12 px-2.5 py-2.5 text-center shadow-[0_6px_0_rgba(0,0,0,0.42)]">
                <div className="w-7 h-7 mx-auto mb-1.5 rounded-lg bg-sky-500/15 border border-sky-400/25 text-sky-300 flex items-center justify-center">
                  <Moon className="w-3.5 h-3.5" />
                </div>
                <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-[#F2D79C]">
                  Zero Cloud
                </div>
                <div className="text-[10px] text-[#A2A2B0] leading-tight mt-0.5">
                  Nightly ping
                </div>
              </div>
            </div>

            <div className="text-center space-y-1 px-2">
              <h2 className="font-display text-[22px] font-bold leading-tight text-[#F6F5F0] drop-shadow-[0_2px_12px_rgba(0,0,0,0.95)]">
                Track every rupee.
                <br />
                Own every byte.
              </h2>
              <p className="text-xs text-[#C6C5CF] leading-relaxed drop-shadow-[0_2px_8px_rgba(0,0,0,0.95)]">
                Your quiet bedtime ledger — alerts stay on your phone, never uploaded anywhere.
              </p>
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  void hapticTap();
                  onStepChange(1);
                }}
                className="w-full py-4 px-5 rounded-2xl bg-[#F3EFE6] text-[#0B0B0E] border border-[#F3EFE6] shadow-[0_4px_0_#7B7569] active:translate-y-[2px] active:shadow-[0_2px_0_#7B7569] transition inline-flex items-center justify-center gap-2 font-display font-bold text-sm uppercase tracking-[0.14em]"
              >
                Get Started
                <ArrowRight className="w-4 h-4" />
              </button>
              <div className="text-center text-[10px] font-medium tracking-[0.06em] uppercase text-[#8A8A98]">
                No sign-in · No servers · Built for your phone
              </div>
              {!Capacitor.isNativePlatform() && (
                <div className="text-center pt-0.5">
                  <a
                    href="/hisab.apk"
                    download="hisab.apk"
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#E5C17B] hover:underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Android APK
                  </a>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Steps 1–3: Frosted Obsidian App Sheet sliding up over the backdrop */}
        {step > 0 && (
          <div className="mt-auto rounded-t-[28px] bg-[#101015]/92 backdrop-blur-xl border-t border-white/15 px-5 pt-3 pb-7 safe-bottom shadow-[0_-20px_60px_rgba(0,0,0,0.88)] z-20 animate-sheet">
            <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3.5" />

            <div className="flex items-center justify-between mb-4">
              <button
                type="button"
                onClick={() => {
                  void hapticTap();
                  onStepChange((step - 1) as 0 | 1 | 2);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#A5A5B4] hover:text-white"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>

              <div className="flex items-center gap-1.5">
                {[1, 2, 3].map((dot) => (
                  <span
                    key={dot}
                    className={`h-1.5 rounded-full transition-all ${
                      dot === step
                        ? 'w-5 bg-[#E5C17B]'
                        : dot < step
                          ? 'w-1.5 bg-emerald-400'
                          : 'w-1.5 bg-white/20'
                    }`}
                  />
                ))}
                <span className="ml-1.5 font-mono-card text-[10px] text-[#F2D79C]">
                  {step}/3
                </span>
              </div>
            </div>

            {step === 1 && (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#E5C17B]/15 border border-[#E5C17B]/30 text-[#F2D79C] flex items-center justify-center shrink-0">
                    <User className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold leading-tight">
                      What should we call you?
                    </h2>
                    <p className="text-[11px] text-[#9898A6]">
                      Personalizes your on-device daily greeting.
                    </p>
                  </div>
                </div>

                <input
                  type="text"
                  autoFocus
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Your first name (e.g. Sidharth)"
                  className="w-full px-4 py-3 rounded-xl bg-[#1A1A22] border border-white/12 text-[#F6F5F0] placeholder:text-[#686876] text-sm font-semibold focus:outline-none focus:border-[#E5C17B]"
                />

                <div className="space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8E8E9E]">
                    Monthly Spending Cap
                  </div>
                  <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1A1A22] border border-white/12 focus-within:border-[#E5C17B]">
                    <span className="font-display text-lg font-bold text-[#E5C17B]">₹</span>
                    <input
                      type="number"
                      value={budget}
                      onChange={(e) => setBudget(e.target.value)}
                      className="w-full bg-transparent text-[#F6F5F0] font-display text-xl font-bold tabular-nums focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    {BUDGET_PRESETS.map((preset) => {
                      const active = parsedBudget === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            void hapticTap();
                            setBudget(String(preset));
                          }}
                          className={`py-2 rounded-xl text-xs font-bold tabular-nums border transition ${
                            active
                              ? 'bg-[#E5C17B]/18 text-[#F2D79C] border-[#E5C17B]/60'
                              : 'bg-[#181820] text-[#9898A6] border-white/10'
                          }`}
                        >
                          ₹{preset / 1000}k
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    onStepChange(2);
                  }}
                  className="w-full py-3.5 rounded-xl bg-[#F3EFE6] text-[#0B0B0E] border border-[#F3EFE6] shadow-[0_3px_0_#7B7569] active:translate-y-[2px] active:shadow-[0_1px_0_#7B7569] transition inline-flex items-center justify-center gap-2 font-bold text-xs uppercase tracking-[0.12em]"
                >
                  Continue
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
                    <CalendarDays className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-display text-lg font-bold leading-tight">
                      When is salary credited?
                    </h2>
                    <p className="text-[11px] text-[#9898A6]">
                      Sets your monthly cycle and expected income day.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-2">
                    {SALARY_DAY_PRESETS.map((p) => {
                      const active = salaryDay === p.day;
                      return (
                        <button
                          key={p.day}
                          type="button"
                          onClick={() => {
                            void hapticTap();
                            setSalaryDay(p.day);
                          }}
                          className={`py-2.5 rounded-xl text-xs font-bold border transition ${
                            active
                              ? 'bg-[#E5C17B]/18 text-[#F2D79C] border-[#E5C17B]/60'
                              : 'bg-[#181820] text-[#9898A6] border-white/10'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center justify-between pt-0.5">
                    <span className="text-xs text-[#9898A6]">Exact salary date (1–31)</span>
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={salaryDay}
                      onChange={(e) =>
                        setSalaryDay(
                          Math.min(31, Math.max(1, Number.parseInt(e.target.value, 10) || 1)),
                        )
                      }
                      className="w-20 px-3 py-1.5 rounded-xl bg-[#1A1A22] border border-white/12 text-[#F6F5F0] text-center font-mono-card text-xs font-bold focus:outline-none focus:border-[#E5C17B]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#8E8E9E]">
                    Monthly Salary (Optional)
                  </div>
                  <div className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#1A1A22] border border-white/12 focus-within:border-[#34D399]">
                    <span className="font-display text-base font-bold text-emerald-300">₹</span>
                    <input
                      type="number"
                      value={monthlyIncome}
                      onChange={(e) => setMonthlyIncome(e.target.value)}
                      placeholder="e.g. 85000"
                      className="w-full bg-transparent text-[#F6F5F0] placeholder:text-[#686876] font-display text-lg font-bold tabular-nums focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#181820] border border-white/10">
                  <div className="flex items-center gap-2.5">
                    <Moon className="w-4 h-4 text-[#E5C17B]" />
                    <div>
                      <div className="text-xs font-semibold text-[#F6F5F0]">Bedtime Check-In</div>
                      <div className="text-[11px] text-[#8E8E9E]">
                        Daily reminder at {formatTime(hour, minute)}
                      </div>
                    </div>
                  </div>
                  <input
                    type="time"
                    value={timeStr}
                    onChange={(e) => setTimeStr(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl bg-[#101016] border border-white/12 text-[#F6F5F0] text-xs tabular-nums focus:outline-none focus:border-[#E5C17B]"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void hapticTap();
                    onStepChange(3);
                  }}
                  className="w-full py-3.5 rounded-xl bg-[#F3EFE6] text-[#0B0B0E] border border-[#F3EFE6] shadow-[0_3px_0_#7B7569] active:translate-y-[2px] active:shadow-[0_1px_0_#7B7569] transition inline-flex items-center justify-center gap-2 font-bold text-xs uppercase tracking-[0.12em]"
                >
                  Review &amp; Finish
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {step === 3 && (() => {
              const isNativeApp = Capacitor.isNativePlatform();
              return (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 flex items-center justify-center shrink-0">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="font-display text-lg font-bold leading-tight">
                        {userName.trim() ? `Ready, ${userName.trim()}.` : 'Ready to launch.'}
                      </h2>
                      <p className="text-[11px] text-[#9898A6]">
                        {isNativeApp
                          ? "Grant local SMS read access to scan this month's spends."
                          : 'Your clean on-device ledger is ready for tracking.'}
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-[#181820] border border-white/10 space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-[#9898A6]">Monthly Cap</span>
                      <strong className="font-display tabular-nums text-[#F6F5F0]">
                        ₹{parsedBudget.toLocaleString('en-IN')}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#9898A6]">Salary Credited</span>
                      <strong className="font-mono-card text-[#F2D79C]">Day {salaryDay}</strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#9898A6]">Bedtime Check-In</span>
                      <strong className="font-mono-card text-[#F6F5F0]">
                        {formatTime(hour, minute)}
                      </strong>
                    </div>
                  </div>

                  {isNativeApp ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => submit(true)}
                        className="neopop-btn-accent w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 font-bold text-xs uppercase tracking-[0.12em] disabled:opacity-60"
                      >
                        {scanning ? 'Scanning SMS Inbox...' : 'Connect SMS & Enter Hisab'}
                        <ArrowRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => submit(false)}
                        className="w-full py-2 text-xs font-medium text-[#8E8E9E] hover:text-white"
                      >
                        Skip SMS scan for now
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {/* Mobile Browser / iOS PWA: clean empty ledger (no test data) */}
                      <button
                        type="button"
                        disabled={scanning}
                        onClick={() => submit(false)}
                        className={`${!isNativeOrPwa ? 'md:hidden ' : ''}neopop-btn-accent w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 font-bold text-xs uppercase tracking-[0.12em] disabled:opacity-60`}
                      >
                        Enter Hisab
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      {/* Desktop Browser Demo: load sample data or start empty */}
                      {!isNativeOrPwa && (
                        <div className="hidden md:block space-y-2">
                          <button
                            type="button"
                            disabled={scanning}
                            onClick={() => submit(true)}
                            className="neopop-btn-accent w-full inline-flex items-center justify-center gap-2 py-3.5 px-4 font-bold text-xs uppercase tracking-[0.12em] disabled:opacity-60"
                          >
                            {scanning ? 'Loading Demo Data...' : 'Load Demo Data & Enter Hisab'}
                            <ArrowRight className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={scanning}
                            onClick={() => submit(false)}
                            className="w-full py-2 text-xs font-medium text-[#8E8E9E] hover:text-white"
                          >
                            Start with empty ledger
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}
      </section>
    </div>
  );
}
