import React, { useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import type { IndicatorUnit } from '../../types';
import {
  formatEditableBR,
  formatIndicatorValue,
  parseBRNumber,
} from '../../utils/brNumber';

export interface BrNumericInputProps {
  value: number | null;
  onConfirm: (nextValue: number | null) => void | Promise<void>;
  unit?: IndicatorUnit;
  customUnit?: string;
  decimals?: number;
  disabled?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  variant?: 'cell' | 'form';
  compact?: boolean;
  displayFormatter?: (value: number | null) => string;
  tooltip?: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
  allowEmpty?: boolean;
}

/**
 * Mandatory Brazilian Numeric Input enforcing all Section 11 rules:
 * - Formatted pt-BR display in view mode (e.g. R$ 1.250,90 / −R$ 2.500,00)
 * - Explicit click or edit icon click enters edit mode
 * - Text input with inputMode="decimal" (never type="number")
 * - Mouse wheel NEVER changes value
 * - ArrowUp / ArrowDown NEVER increment or decrement value
 * - Enter confirms and returns to view mode; Esc or Cancel restores prior value
 * - Clicking outside NEVER silently saves dirty changes
 */
export const BrNumericInput: React.FC<BrNumericInputProps> = ({
  value,
  onConfirm,
  unit = 'currency',
  customUnit = '',
  decimals = 2,
  disabled = false,
  readOnly = false,
  placeholder = '—',
  variant = 'form',
  compact = false,
  displayFormatter,
  tooltip,
  label,
  ariaLabel,
  className = '',
  allowEmpty = true,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pendingOutsideConfirm, setPendingOutsideConfirm] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const effectiveDecimals = unit === 'integer' ? 0 : unit === 'currency' ? 2 : decimals;

  const startEdit = () => {
    if (disabled || readOnly) return;
    const initial = formatEditableBR(value, effectiveDecimals);
    setDraft(initial);
    setError(null);
    setIsDirty(false);
    setPendingOutsideConfirm(false);
    setIsEditing(true);
  };

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  // Outside click detection: NEVER save silently when modified!
  useEffect(() => {
    if (!isEditing) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        if (!isDirty) {
          setIsEditing(false);
          setError(null);
          setPendingOutsideConfirm(false);
        } else {
          // Do NOT save silently! Highlight explicit confirm/cancel controls
          setPendingOutsideConfirm(true);
        }
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    return () => document.removeEventListener('mousedown', handleMouseDown);
  }, [isEditing, isDirty]);

  const handleConfirm = async () => {
    const parsed = parseBRNumber(draft);
    if (!parsed.valid) {
      setError(parsed.error || 'Valor inválido.');
      return;
    }
    if (!allowEmpty && parsed.value === null) {
      setError('Informe um valor numérico.');
      return;
    }
    setError(null);
    setPendingOutsideConfirm(false);
    setIsEditing(false);
    setIsDirty(false);
    await onConfirm(parsed.value);
  };

  const handleCancel = () => {
    setError(null);
    setPendingOutsideConfirm(false);
    setIsDirty(false);
    setIsEditing(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Strictly block ArrowUp / ArrowDown from incrementing or decrementing
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleConfirm();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      handleCancel();
      return;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLInputElement>) => {
    // Never allow scroll wheel to change numeric value
    e.stopPropagation();
  };

  const fullFormatted =
    value === null || value === undefined
      ? placeholder
      : formatIndicatorValue(value, unit, effectiveDecimals, customUnit);

  const formattedDisplay =
    value === null || value === undefined
      ? placeholder
      : displayFormatter
        ? displayFormatter(value)
        : fullFormatted;

  const isNegative = value !== null && value !== undefined && value < 0;

  if (!isEditing) {
    if (variant === 'cell') {
      return (
        <button
          type="button"
          onClick={startEdit}
          disabled={disabled || readOnly}
          title={tooltip || (value !== null ? fullFormatted : 'Clique para lançar valor')}
          aria-label={ariaLabel || `Editar valor ${fullFormatted}`}
          className={`group w-full rounded text-right font-mono tabular-nums flex items-center justify-end transition-colors ${
            compact
              ? 'min-h-[28px] px-1 py-0.5 text-[11px] leading-tight gap-0.5'
              : 'min-h-[34px] px-2.5 py-1.5 text-[13px] gap-1.5'
          } ${
            disabled || readOnly
              ? 'cursor-default text-slate-700 dark:text-slate-300'
              : 'cursor-pointer hover:bg-indigo-50/80 dark:hover:bg-indigo-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
          } ${
            value === null
              ? 'text-slate-400 dark:text-slate-500 font-normal'
              : isNegative
                ? 'text-rose-600 dark:text-rose-400 font-medium'
                : 'text-slate-900 dark:text-slate-100 font-medium'
          } ${className}`}
        >
          <span className="truncate">{formattedDisplay}</span>
          {!compact && !disabled && !readOnly && (
            <Pencil className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 shrink-0 transition-opacity" />
          )}
        </button>
      );
    }

    return (
      <div className={className}>
        {label && (
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            {label}
          </label>
        )}
        <button
          type="button"
          onClick={startEdit}
          disabled={disabled || readOnly}
          aria-label={ariaLabel || label || `Editar ${fullFormatted}`}
          className={`group w-full h-10 px-3 rounded-lg border text-left font-mono tabular-nums text-sm flex items-center justify-between gap-2 transition-colors ${
            disabled || readOnly
              ? 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-500 cursor-not-allowed'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-indigo-400 dark:hover:border-indigo-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
          }`}
        >
          <span
            className={
              value === null
                ? 'text-slate-400 dark:text-slate-500'
                : isNegative
                  ? 'text-rose-600 dark:text-rose-400 font-medium'
                  : 'text-slate-900 dark:text-slate-100 font-medium'
            }
          >
            {formattedDisplay}
          </span>
          {!disabled && !readOnly && (
            <span className="inline-flex items-center gap-1 text-xs font-sans text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400">
              <Pencil className="w-3.5 h-3.5" />
            </span>
          )}
        </button>
      </div>
    );
  }

  const floatingCompact = variant === 'cell' && compact;

  return (
    <div
      ref={containerRef}
      className={`relative ${floatingCompact ? 'h-[28px]' : ''} ${className}`}
    >
      {variant === 'form' && label && (
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
          {label}
        </label>
      )}
      <div
        className={
          floatingCompact
            ? 'absolute right-0 top-1/2 -translate-y-1/2 z-40 min-w-[186px] rounded-lg bg-white dark:bg-slate-900 shadow-xl'
            : ''
        }
      >
        <div
          className={`flex items-center gap-1 rounded-lg border bg-white dark:bg-slate-900 transition-colors ${
            error
              ? 'border-rose-500 ring-2 ring-rose-500/20'
              : pendingOutsideConfirm
                ? 'border-amber-500 ring-2 ring-amber-500/25'
                : 'border-indigo-500 ring-2 ring-indigo-500/20'
          } ${variant === 'cell' ? 'px-1.5 py-0.5' : 'px-2.5 py-1.5'}`}
        >
          {unit === 'currency' && (
            <span className="text-xs font-mono text-slate-400 select-none shrink-0">R$</span>
          )}
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            aria-label={ariaLabel || label || 'Campo numérico brasileiro'}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setIsDirty(true);
              setPendingOutsideConfirm(false);
              if (error) setError(null);
            }}
            onKeyDown={handleKeyDown}
            onWheel={handleWheel}
            placeholder={unit === 'currency' ? '0,00' : '0'}
            className={`w-full min-w-[78px] bg-transparent font-mono tabular-nums text-right text-slate-900 dark:text-slate-100 focus:outline-none ${
              variant === 'cell' ? 'text-[12px] py-0.5' : 'text-sm py-0.5'
            }`}
          />
          {unit === 'percent' && (
            <span className="text-xs font-mono text-slate-400 select-none shrink-0">%</span>
          )}
          <button
            type="button"
            onClick={() => void handleConfirm()}
            title="Confirmar (Enter)"
            aria-label="Confirmar valor"
            className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white shrink-0 transition-colors cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleCancel}
            title="Cancelar (Esc)"
            aria-label="Cancelar edição"
            className="p-1 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        {error && (
          <p className="mt-1 px-1.5 pb-1 text-[11px] font-medium text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        {!error && pendingOutsideConfirm && (
          <p className="mt-1 px-1.5 pb-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            Alteração não salva: confirme (Enter) ou cancele (Esc).
          </p>
        )}
      </div>
    </div>
  );
};
