import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectableListOption<T extends string = string> {
  value: T;
  label: string;
  sublabel?: string;
  count?: number;
  group?: string;
  icon?: React.ReactNode;
  dotClassName?: string;
  disabled?: boolean;
}

interface SelectableListBaseProps<T extends string> {
  options: SelectableListOption<T>[];
  ariaLabel: string;
  label?: string;
  placeholder?: string;
  leadingIcon?: React.ReactNode;
  testId?: string;
  optionTestIdPrefix?: string;
  className?: string;
  menuAlign?: 'left' | 'right';
  disabled?: boolean;
}

interface SingleSelectableListProps<T extends string>
  extends SelectableListBaseProps<T> {
  multiple?: false;
  value: T;
  onChange: (value: T) => void;
}

interface MultiSelectableListProps<T extends string>
  extends SelectableListBaseProps<T> {
  multiple: true;
  selectedValues: T[];
  onToggle: (value: T) => void;
  allValue?: T;
  onClearAll?: () => void;
  clearLabel?: string;
}

export type SelectableListMenuProps<T extends string = string> =
  | SingleSelectableListProps<T>
  | MultiSelectableListProps<T>;

export function SelectableListMenu<T extends string = string>(
  props: SelectableListMenuProps<T>,
) {
  const {
    options,
    ariaLabel,
    label,
    placeholder = 'Select',
    leadingIcon,
    testId,
    optionTestIdPrefix,
    className = '',
    menuAlign = 'left',
    disabled = false,
  } = props;

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listboxId = useId();
  const labelId = useId();

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const summary = useMemo(() => {
    if (props.multiple) {
      const selectedSet = new Set(props.selectedValues);
      const allOpt = props.allValue
        ? options.find((opt) => opt.value === props.allValue)
        : undefined;

      if (selectedSet.size === 0) {
        return {
          text: allOpt?.label ?? placeholder,
          count: allOpt?.count,
          icon: allOpt?.icon ?? leadingIcon,
          dotClassName: allOpt?.dotClassName,
          isFiltered: false,
        };
      }

      const matched = options.filter((opt) => selectedSet.has(opt.value));
      if (matched.length === 1) {
        return {
          text: matched[0].label,
          count: matched[0].count,
          icon: matched[0].icon ?? leadingIcon,
          dotClassName: matched[0].dotClassName,
          isFiltered: true,
        };
      }

      const totalCount = matched.reduce(
        (sum, opt) => sum + (typeof opt.count === 'number' ? opt.count : 0),
        0,
      );
      const firstLabel = matched[0]?.label ?? placeholder;
      return {
        text: `${firstLabel} + ${matched.length - 1}`,
        count: totalCount > 0 ? totalCount : matched.length,
        icon: leadingIcon,
        dotClassName: undefined,
        isFiltered: true,
      };
    }

    const activeOpt =
      options.find((opt) => opt.value === props.value) ?? options[0];
    const defaultValue = options[0]?.value;
    return {
      text: activeOpt?.label ?? placeholder,
      count: activeOpt?.count,
      icon: activeOpt?.icon ?? leadingIcon,
      dotClassName: activeOpt?.dotClassName,
      isFiltered:
        activeOpt !== undefined &&
        defaultValue !== undefined &&
        activeOpt.value !== defaultValue,
    };
  }, [leadingIcon, options, placeholder, props]);

  const handleSelectOption = (opt: SelectableListOption<T>) => {
    if (opt.disabled) return;
    if (props.multiple) {
      if (props.allValue && opt.value === props.allValue) {
        props.onClearAll?.();
        setOpen(false);
        return;
      }
      props.onToggle(opt.value);
      return;
    }

    props.onChange(opt.value);
    setOpen(false);
  };

  let lastGroup: string | undefined;

  return (
    <div ref={containerRef} className={`relative w-full min-w-0 ${className}`}>
      {label && (
        <span
          id={labelId}
          className="block text-[11px] font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1"
        >
          {label}
        </span>
      )}

      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-testid={testId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-labelledby={label ? labelId : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full min-w-0 min-h-[48px] inline-flex items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] dark:focus-visible:ring-[#9BB39E] disabled:opacity-50 ${
          open || summary.isFiltered
            ? 'border-[#123524] dark:border-[#9BB39E] bg-[#FAF8F3] dark:bg-[#141D18] text-[#123524] dark:text-[#F3EFE6]'
            : 'border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6] hover:border-[#1F4E3D]/60 dark:hover:border-[#9BB39E]/60'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 flex-1">
          {summary.dotClassName && (
            <span
              aria-hidden="true"
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${summary.dotClassName}`}
            />
          )}
          {summary.icon && (
            <span aria-hidden="true" className="shrink-0 text-[#1F4E3D] dark:text-[#9BB39E]">
              {summary.icon}
            </span>
          )}
          <span className="truncate">{summary.text}</span>
        </span>

        <span className="inline-flex items-center gap-1.5 shrink-0">
          {typeof summary.count === 'number' && (
            <span className="font-mono-tabular inline-flex items-center justify-center min-w-[22px] h-5 px-1.5 rounded-md bg-[#EBF0EA] dark:bg-[#223028] text-[11px] font-semibold text-[#1F4E3D] dark:text-[#D9E5DC]">
              {summary.count}
            </span>
          )}
          <ChevronDown
            aria-hidden="true"
            className={`w-4 h-4 text-[#526057] dark:text-[#9BB39E] transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {open && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={ariaLabel}
          aria-multiselectable={props.multiple ? true : undefined}
          className={`absolute ${
            menuAlign === 'right' ? 'right-0' : 'left-0'
          } top-full mt-1.5 z-40 w-full sm:min-w-[240px] max-h-[60dvh] overflow-y-auto rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#17201B] p-1.5 shadow-xl space-y-0.5`}
        >
          {props.multiple &&
            props.selectedValues.length > 0 &&
            props.onClearAll && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 mb-1 border-b border-[#E4DDD0]/80 dark:border-[#2A3830]">
                <span className="text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E]">
                  {props.selectedValues.length} selected
                </span>
                <button
                  type="button"
                  onClick={() => {
                    props.onClearAll?.();
                    setOpen(false);
                  }}
                  className="text-[11px] font-semibold text-[#1F4E3D] dark:text-[#A9CBB2] hover:underline min-h-[32px] px-1.5"
                >
                  {props.clearLabel || 'Reset'}
                </button>
              </div>
            )}

          {options.map((opt) => {
            const showGroupHeader = Boolean(opt.group && opt.group !== lastGroup);
            if (opt.group) {
              lastGroup = opt.group;
            }

            const isAllOption = Boolean(
              props.multiple && props.allValue && opt.value === props.allValue,
            );
            const isSelected = props.multiple
              ? isAllOption
                ? props.selectedValues.length === 0
                : props.selectedValues.includes(opt.value)
              : props.value === opt.value;

            return (
              <React.Fragment key={opt.value}>
                {showGroupHeader && (
                  <div
                    role="presentation"
                    className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#526057] dark:text-[#9BB39E]"
                  >
                    {opt.group}
                  </div>
                )}

                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  data-testid={
                    optionTestIdPrefix
                      ? `${optionTestIdPrefix}-${opt.value}`
                      : undefined
                  }
                  onClick={() => handleSelectOption(opt)}
                  className={`w-full min-h-[44px] flex items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] dark:focus-visible:ring-[#9BB39E] disabled:opacity-50 ${
                    isSelected
                      ? 'bg-[#EBF0EA] dark:bg-[#223028] text-[#123524] dark:text-[#F3EFE6] font-semibold'
                      : 'text-[#1D2923] dark:text-[#E5EBE7] hover:bg-[#FAF8F3] dark:hover:bg-[#1E2A23]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0 flex-1">
                    {opt.dotClassName && (
                      <span
                        aria-hidden="true"
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${opt.dotClassName}`}
                      />
                    )}
                    {opt.icon && (
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-[#1F4E3D] dark:text-[#9BB39E]"
                      >
                        {opt.icon}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      {opt.sublabel && (
                        <span className="block truncate text-[11px] font-normal text-[#526057] dark:text-[#9BB39E]">
                          {opt.sublabel}
                        </span>
                      )}
                    </span>
                  </span>

                  <span className="inline-flex items-center gap-2 shrink-0">
                    {typeof opt.count === 'number' && (
                      <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                        {opt.count}
                      </span>
                    )}
                    <span
                      aria-hidden="true"
                      className={`w-4 h-4 flex items-center justify-center ${
                        isSelected
                          ? 'text-[#123524] dark:text-[#A9CBB2]'
                          : 'text-transparent'
                      }`}
                    >
                      <Check className="w-4 h-4" />
                    </span>
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
