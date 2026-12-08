export function formatCount(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${+(n / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
  return `${Math.round(n)}`;
}

export function formatPercent(f: number, digits = 1): string {
  const p = f * 100;
  if (p > 0 && p < 0.1 && digits <= 1) return `${+p.toFixed(2)}%`;
  return `${+p.toFixed(digits)}%`;
}

export function formatMoney(billions: number): string {
  if (billions >= 1000) return `$${+(billions / 1000).toFixed(2)}T`;
  if (billions >= 1) return `$${+billions.toFixed(1)}B`;
  return `$${Math.round(billions * 1000)}M`;
}
