import type { IndicatorUnit } from '../types';

export const BR_MINUS = '−';

/**
 * Formats a numeric value using Brazilian standards (pt-BR).
 * Examples:
 * - currency: R$ 0,00 | R$ 1.250,90 | −R$ 2.500,00
 * - percent: 35,40% | −4,20%
 * - integer: 1.250
 * - decimal: 1.250,50
 */
export function formatBRNumber(
  value: number | null | undefined,
  decimals = 2
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const safeDecimals = Math.max(0, Math.min(6, Math.round(decimals)));
  const isNegative = value < 0;
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('pt-BR', {
    minimumFractionDigits: safeDecimals,
    maximumFractionDigits: safeDecimals,
  });
  return isNegative ? `${BR_MINUS}${formatted}` : formatted;
}

export function formatCurrencyBR(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const normalized = Object.is(value, -0) ? 0 : value;
  const isNegative = normalized < 0;
  const abs = Math.abs(normalized);
  const formatted = abs.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return isNegative ? `${BR_MINUS}R$ ${formatted}` : `R$ ${formatted}`;
}

export function formatPercentBR(
  value: number | null | undefined,
  decimals = 2
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const normalized = Object.is(value, -0) ? 0 : value;
  return `${formatBRNumber(normalized, decimals)}%`;
}

export function formatIndicatorValue(
  value: number | null | undefined,
  unit: IndicatorUnit,
  decimals = 2,
  customUnit = ''
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const normalized = Object.is(value, -0) ? 0 : value;
  switch (unit) {
    case 'currency':
      return formatCurrencyBR(normalized);
    case 'percent':
      return formatPercentBR(normalized, decimals);
    case 'integer':
      return formatBRNumber(Math.round(normalized), 0);
    case 'decimal':
      return formatBRNumber(normalized, decimals);
    case 'days':
      return `${formatBRNumber(normalized, decimals === 0 ? 0 : 1)} dias`;
    case 'hours':
      return `${formatBRNumber(normalized, decimals === 0 ? 0 : 1)} h`;
    case 'units':
      return `${formatBRNumber(normalized, decimals === 0 ? 0 : decimals)} un.`;
    case 'index':
      return `${formatBRNumber(normalized, decimals)}x`;
    case 'custom':
      return customUnit
        ? `${formatBRNumber(normalized, decimals)} ${customUnit}`
        : formatBRNumber(normalized, decimals);
    default:
      return formatBRNumber(normalized, decimals);
  }
}

/**
 * Formats a number into an editable Brazilian decimal string without currency prefix.
 * Example: 1250.9 -> "1.250,90", -2500 -> "-2.500,00"
 */
export function formatEditableBR(
  value: number | null | undefined,
  decimals = 2
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '';
  }
  const safeDecimals = Math.max(0, Math.min(6, Math.round(decimals)));
  const isNegative = value < 0;
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('pt-BR', {
    minimumFractionDigits: safeDecimals,
    maximumFractionDigits: safeDecimals,
  });
  return isNegative ? `-${formatted}` : formatted;
}

/**
 * Parses a Brazilian formatted or raw pasted numeric string into a JS number.
 * Supports:
 *  - "R$ 1.250,90" -> 1250.9
 *  - "−R$ 2.500,00" / "-R$ 2.500,00" / "-2500,00" -> -2500
 *  - "150000" -> 150000
 *  - "35,4%" -> 35.4
 *  - "1,250.90" (US pasted Excel format) -> 1250.9
 *  - "" -> null
 * Returns { valid: boolean, value: number | null, error?: string }
 */
export function parseBRNumber(raw: string): {
  valid: boolean;
  value: number | null;
  error?: string;
} {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '—') {
    return { valid: true, value: null };
  }

  // Normalize unicode minus and strip currency/percent/spaces
  let cleaned = trimmed
    .replace(/\u2212/g, '-')
    .replace(/R\$/gi, '')
    .replace(/%/g, '')
    .replace(/\s+/g, '');

  // Handle parentheses negative notation e.g. (1.250,00)
  let isNegative = false;
  if (cleaned.startsWith('(') && cleaned.endsWith(')')) {
    isNegative = true;
    cleaned = cleaned.slice(1, -1);
  }

  if (cleaned.startsWith('-')) {
    isNegative = !isNegative;
    cleaned = cleaned.slice(1);
  } else if (cleaned.startsWith('+')) {
    cleaned = cleaned.slice(1);
  }

  if (!cleaned || !/^[0-9.,]+$/.test(cleaned)) {
    return {
      valid: false,
      value: null,
      error: 'Digite apenas números, ponto de milhar e vírgula decimal.',
    };
  }

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    // Determine which is the decimal separator (the rightmost one)
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      // pt-BR: 1.250.000,90
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // en-US pasted: 1,250,000.90
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    // Multiple commas would be invalid unless thousands, in pt-BR single comma is decimal
    const parts = cleaned.split(',');
    if (parts.length > 2) {
      return {
        valid: false,
        value: null,
        error: 'Formato decimal inválido (múltiplas vírgulas).',
      };
    }
    normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    // Only dots: could be pt-BR thousands (1.250 or 1.500.000) or decimal (12.5)
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      // Multiple dots => thousands separator (e.g. 1.500.000)
      const validGroups = parts.slice(1).every((p) => p.length === 3);
      if (!validGroups) {
        return {
          valid: false,
          value: null,
          error: 'Separador de milhares inválido.',
        };
      }
      normalized = cleaned.replace(/\./g, '');
    } else {
      // Single dot: if right side has exactly 3 digits and left side >= 1 digit (e.g. 1.250),
      // treat as BR thousands unless left is 0 (0.125)
      const [left, right] = parts;
      if (right.length === 3 && left !== '0' && left.length <= 3) {
        normalized = left + right;
      } else {
        normalized = cleaned;
      }
    }
  }

  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    return { valid: false, value: null, error: 'Valor numérico inválido.' };
  }

  const signed = isNegative ? -num : num;
  // Round to 6 decimals to avoid IEEE754 noise
  const rounded = Math.round(signed * 1_000_000) / 1_000_000;
  return { valid: true, value: Object.is(rounded, -0) ? 0 : rounded };
}

export function formatCompactBR(
  value: number | null | undefined,
  unit: IndicatorUnit
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? BR_MINUS : '';
  const prefix = unit === 'currency' ? 'R$ ' : '';
  const suffix = unit === 'percent' ? '%' : '';

  if (unit === 'percent') {
    return `${sign}${abs.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${prefix}${(abs / 1_000_000).toLocaleString('pt-BR', {
      maximumFractionDigits: 2,
    })}M${suffix}`;
  }
  if (abs >= 1_000) {
    return `${sign}${prefix}${(abs / 1_000).toLocaleString('pt-BR', {
      maximumFractionDigits: 1,
    })}k${suffix}`;
  }
  return formatIndicatorValue(value, unit, unit === 'integer' ? 0 : 2);
}

export const MONTHS_PT_SHORT = [
  'Jan',
  'Fev',
  'Mar',
  'Abr',
  'Mai',
  'Jun',
  'Jul',
  'Ago',
  'Set',
  'Out',
  'Nov',
  'Dez',
] as const;

export const MONTHS_PT_FULL = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const;
