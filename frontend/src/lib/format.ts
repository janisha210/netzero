/** Format exact integer minor units (paise) into display currency strings. */
export function formatPaise(amountPaise: number, currency = 'INR', showDecimals = false): string {
  const safe = Math.trunc(Number(amountPaise) || 0);
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const major = Math.floor(abs / 100);
  const minor = abs % 100;

  let formattedInt: string;
  let symbol: string;
  const ccy = (currency || 'INR').toUpperCase();

  if (ccy === 'INR') {
    const s = String(major);
    if (s.length > 3) {
      const last3 = s.slice(-3);
      let rest = s.slice(0, -3);
      const groups: string[] = [];
      while (rest.length > 2) {
        groups.unshift(rest.slice(-2));
        rest = rest.slice(0, -2);
      }
      if (rest) groups.unshift(rest);
      formattedInt = `${groups.join(',')},${last3}`;
    } else {
      formattedInt = s;
    }
    symbol = '₹';
  } else {
    formattedInt = major.toLocaleString('en-US');
    symbol = ccy === 'USD' ? '$' : ccy === 'EUR' ? '€' : ccy === 'GBP' ? '£' : `${ccy} `;
  }

  if (minor > 0 || showDecimals) {
    return `${sign}${symbol}${formattedInt}.${String(minor).padStart(2, '0')}`;
  }
  return `${sign}${symbol}${formattedInt}`;
}

export function formatShortPaise(amountPaise: number, currency = 'INR'): string {
  const major = Math.floor(Math.abs(amountPaise) / 100);
  const sign = amountPaise < 0 ? '-' : '';
  const sym = currency.toUpperCase() === 'INR' ? '₹' : '$';
  if (major >= 10_000_000) return `${sign}${sym}${(major / 10_000_000).toFixed(2)}Cr`;
  if (major >= 100_000) return `${sign}${sym}${(major / 100_000).toFixed(2)}L`;
  if (major >= 1_000) return `${sign}${sym}${(major / 1_000).toFixed(major % 1000 === 0 ? 0 : 1)}k`;
  return `${sign}${sym}${major}`;
}

export function formatTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatPct(pctStr?: string): string {
  if (!pctStr) return '0.00%';
  const n = Number(pctStr);
  if (Number.isNaN(n)) return `${pctStr}%`;
  return `${n.toFixed(2)}%`;
}

export function formatDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatClock(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

/** Net positions always carry an explicit sign so direction never relies on colour alone. */
export function formatSigned(amountPaise: number, currency = 'INR'): string {
  if (!amountPaise) return formatPaise(0, currency);
  return amountPaise > 0 ? `+${formatPaise(amountPaise, currency)}` : formatPaise(amountPaise, currency).replace('-', '−');
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase();
}
