export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round(rupees * 100);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

export function formatPaise(paise: number, compact = false): string {
  const rupees = Math.round(paise / 100);
  const abs = Math.abs(rupees);
  const prefix = rupees < 0 ? '-₹' : '₹';
  if (compact && abs >= 100000) {
    return `${prefix}${(abs / 100000).toFixed(1)}L`;
  }
  return `${prefix}${abs.toLocaleString('en-IN')}`;
}

export function formatPaiseExact(paise: number): string {
  const rupees = paise / 100;
  const abs = Math.abs(rupees);
  const prefix = rupees < 0 ? '-₹' : '₹';
  return `${prefix}${abs.toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function toDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function toMonthKey(ts: number): string {
  return toDateKey(ts).slice(0, 7);
}

export function makeId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
