import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  group?: string;
  icon?: React.ReactNode;
}

interface BaseProps {
  options: SelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  label?: string;
  clearable?: boolean;
  disabled?: boolean;
  className?: string;
  emptyText?: string;
  ariaLabel?: string;
  footerAction?: {
    label: string;
    onClick: () => void;
  };
}

interface SingleSelectProps extends BaseProps {
  multiple?: false;
  value: string;
  onChange: (value: string) => void;
}

interface MultiSelectProps extends BaseProps {
  multiple: true;
  value: string[];
  onChange: (value: string[]) => void;
}

export type SearchableSelectProps = SingleSelectProps | MultiSelectProps;

/**
 * Floating searchable dropdown rendered via React Portal so it never clips
 * inside tables, modals, or scrollable containers. Supports single & multi-select
 * with removable chips, grouped options, keyboard navigation, and clear button.
 */
export const SearchableSelect: React.FC<SearchableSelectProps> = (props) => {
  const {
    options,
    placeholder = 'Selecionar...',
    searchPlaceholder = 'Pesquisar...',
    label,
    clearable = true,
    disabled = false,
    className = '',
    emptyText = 'Nenhuma opção encontrada.',
    ariaLabel,
    footerAction,
  } = props;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  }>({ top: 0, left: 0, width: 240, openUp: false });

  const triggerRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const selectedValues = useMemo<string[]>(() => {
    if (props.multiple) return props.value;
    return props.value ? [props.value] : [];
  }, [props]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.description && o.description.toLowerCase().includes(q)) ||
        (o.group && o.group.toLowerCase().includes(q))
    );
  }, [options, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, SelectOption[]>();
    for (const opt of filtered) {
      const g = opt.group || '';
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(opt);
    }
    return Array.from(map.entries());
  }, [filtered]);

  const updatePosition = () => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const panelHeight = 290;
    const openUp = spaceBelow < panelHeight && rect.top > panelHeight;
    const width = Math.max(rect.width, 220);
    const maxLeft = window.innerWidth - width - 12;
    setCoords({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.max(12, Math.min(rect.left, maxLeft)),
      width,
      openUp,
    });
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setTimeout(() => searchInputRef.current?.focus(), 10);

    const onScrollOrResize = () => updatePosition();
    const onOutsideClick = (e: MouseEvent) => {
      if (
        triggerRef.current?.contains(e.target as Node) ||
        panelRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    };

    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    document.addEventListener('mousedown', onOutsideClick);
    return () => {
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
      document.removeEventListener('mousedown', onOutsideClick);
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  const toggleOption = (val: string) => {
    if (props.multiple) {
      const exists = props.value.includes(val);
      const next = exists ? props.value.filter((v) => v !== val) : [...props.value, val];
      props.onChange(next);
    } else {
      props.onChange(val);
      setOpen(false);
      setQuery('');
    }
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (props.multiple) {
      props.onChange([]);
    } else {
      props.onChange('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0
      );
      return;
    }
    if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      toggleOption(filtered[activeIndex].value);
    }
  };

  const selectedOptions = options.filter((o) => selectedValues.includes(o.value));

  return (
    <div className={className} ref={triggerRef}>
      {label && (
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
          {label}
        </label>
      )}
      <div
        role="combobox"
        tabIndex={disabled ? -1 : 0}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel || label || placeholder}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={handleKeyDown}
        className={`min-h-[40px] w-full px-3 py-1.5 rounded-lg border flex items-center justify-between gap-2 text-sm transition-colors ${
          disabled
            ? 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-400 cursor-not-allowed'
            : open
              ? 'bg-white dark:bg-slate-900 border-indigo-500 ring-2 ring-indigo-500/20 cursor-pointer'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 cursor-pointer'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
          {props.multiple ? (
            selectedOptions.length > 0 ? (
              selectedOptions.map((opt) => (
                <span
                  key={opt.value}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-xs font-medium max-w-[180px]"
                >
                  <span className="truncate">{opt.label}</span>
                  <button
                    type="button"
                    aria-label={`Remover ${opt.label}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onChange(props.value.filter((v) => v !== opt.value));
                    }}
                    className="hover:text-indigo-900 dark:hover:text-white shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))
            ) : (
              <span className="text-slate-400 dark:text-slate-500 truncate">{placeholder}</span>
            )
          ) : selectedOptions[0] ? (
            <span className="inline-flex items-center gap-2 text-slate-900 dark:text-slate-100 font-medium truncate">
              {selectedOptions[0].icon && (
                <span className="shrink-0 text-slate-500">{selectedOptions[0].icon}</span>
              )}
              <span className="truncate">{selectedOptions[0].label}</span>
            </span>
          ) : (
            <span className="text-slate-400 dark:text-slate-500 truncate">{placeholder}</span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {clearable && selectedValues.length > 0 && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label="Limpar seleção"
              className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <ChevronDown
            className={`w-4 h-4 text-slate-400 transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </div>
      </div>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            style={{
              position: 'fixed',
              top: coords.openUp ? undefined : coords.top,
              bottom: coords.openUp ? window.innerHeight - coords.top : undefined,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
          >
            <div className="p-2 border-b border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Limpar busca"
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div role="listbox" className="max-h-60 overflow-y-auto py-1">
              {filtered.length === 0 ? (
                <div className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  {emptyText}
                </div>
              ) : (
                grouped.map(([groupName, groupOpts]) => (
                  <div key={groupName || '_ungrouped'}>
                    {groupName && (
                      <div className="px-3 py-1.5 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                        {groupName}
                      </div>
                    )}
                    {groupOpts.map((opt) => {
                      const flatIdx = filtered.indexOf(opt);
                      const isSelected = selectedValues.includes(opt.value);
                      const isActive = flatIdx === activeIndex;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onMouseEnter={() => setActiveIndex(flatIdx)}
                          onClick={() => toggleOption(opt.value)}
                          className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between gap-2 transition-colors ${
                            isActive
                              ? 'bg-indigo-50 dark:bg-indigo-500/15'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          } ${
                            isSelected
                              ? 'text-indigo-700 dark:text-indigo-300 font-medium'
                              : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                            <div className="min-w-0">
                              <div className="truncate">{opt.label}</div>
                              {opt.description && (
                                <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                                  {opt.description}
                                </div>
                              )}
                            </div>
                          </div>
                          {isSelected && (
                            <Check className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
            {footerAction && (
              <div className="border-t border-slate-100 dark:border-slate-800 p-1.5 bg-slate-50/70 dark:bg-slate-900/90">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    footerAction.onClick();
                  }}
                  className="w-full px-3 py-2 rounded-lg text-xs font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/15 text-left transition-colors flex items-center gap-1.5"
                >
                  {footerAction.label}
                </button>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};
