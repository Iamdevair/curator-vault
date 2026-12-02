import { formatUnits, parseUnits } from 'viem';
import { EXPLORER_BASE_URL } from '../contracts';

const numberFormatterCache = new Map<string, Intl.NumberFormat>();

function getNumberFormatter(maxFractionDigits: number, minFractionDigits = 0): Intl.NumberFormat {
  const key = `${minFractionDigits}:${maxFractionDigits}`;
  let formatter = numberFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: minFractionDigits,
      maximumFractionDigits: maxFractionDigits,
    });
    numberFormatterCache.set(key, formatter);
  }
  return formatter;
}

const timeFormatter = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatNumber(
  value: number | null | undefined,
  maxFractionDigits = 4,
  minFractionDigits = 0,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return getNumberFormatter(maxFractionDigits, minFractionDigits).format(value);
}

export function formatTokenAmount(
  amount: bigint | null | undefined,
  decimals = 18,
  maxFractionDigits = 4,
): string {
  if (amount === null || amount === undefined) {
    return '—';
  }
  if (amount === 0n) {
    return '0';
  }
  const rawStr = formatUnits(amount, decimals);
  const num = Number(rawStr);
  if (!Number.isFinite(num)) {
    return rawStr;
  }
  const abs = Math.abs(num);
  const threshold = Math.pow(10, -maxFractionDigits);
  if (abs > 0 && maxFractionDigits > 0 && abs < threshold) {
    return `<${threshold.toFixed(maxFractionDigits)}`;
  }
  return getNumberFormatter(maxFractionDigits).format(num);
}

export function formatUsdOrRatio(
  value: number | null | undefined,
  suffix = '',
  maxFractionDigits = 6,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const abs = Math.abs(value);
  const digits = abs > 0 && abs < 0.01 ? Math.max(maxFractionDigits, 6) : maxFractionDigits;
  const formatted = getNumberFormatter(digits).format(value);
  return suffix ? `${formatted} ${suffix}` : formatted;
}

export function formatTimestamp(timestampMs: number | null | undefined): string {
  if (timestampMs === null || timestampMs === undefined || !Number.isFinite(timestampMs)) {
    return '—';
  }
  return timeFormatter.format(new Date(timestampMs));
}

export function shortenAddress(addr: string | null | undefined, chars = 4): string {
  if (!addr) return '—';
  if (addr.length <= chars * 2 + 2) return addr;
  return `${addr.slice(0, 2 + chars)}…${addr.slice(-chars)}`;
}

export function getTxUrl(hash: string): string {
  return `${EXPLORER_BASE_URL}/tx/${hash}`;
}

export function getAddressUrl(addr: string): string {
  return `${EXPLORER_BASE_URL}/address/${addr}`;
}

export function parseTokenInput(
  raw: string,
  decimals = 18,
): { value?: bigint; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: 'Enter an amount.' };
  }
  if (trimmed.startsWith('-')) {
    return { error: 'Amount cannot be negative.' };
  }
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    return { error: 'Enter a valid numeric amount.' };
  }
  let normalized = trimmed;
  if (normalized.startsWith('.')) {
    normalized = `0${normalized}`;
  }
  if (normalized.endsWith('.')) {
    normalized = normalized.slice(0, -1);
  }
  const parts = normalized.split('.');
  if (parts.length === 2 && parts[1].length > decimals) {
    return { error: `Maximum ${decimals} decimal places allowed.` };
  }
  try {
    const value = parseUnits(normalized, decimals);
    return { value };
  } catch {
    return { error: 'Amount is out of supported range.' };
  }
}
