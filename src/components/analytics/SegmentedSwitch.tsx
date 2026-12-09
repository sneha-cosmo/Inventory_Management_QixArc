import React, { useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  title?: string;
}

export type SwitchTrigger = 'pointer' | 'arrow' | 'keyboard';

interface SegmentedSwitchProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: NoInfer<T>, trigger?: SwitchTrigger) => void;
  onOptionIntent?: (value: NoInfer<T>) => void;
  ariaLabel: string;
  idPrefix: string;
  className?: string;
}

export function SegmentedSwitch<T extends string>({
  options,
  value,
  onChange,
  onOptionIntent,
  ariaLabel,
  idPrefix,
  className = ''
}: SegmentedSwitchProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const prefersReducedMotion = useReducedMotion();

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = options.length;
    if (count === 0) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const target = options[nextIndex];
      onOptionIntent?.(target.value);
      onChange(target.value, 'arrow');
      buttonRefs.current[nextIndex]?.focus();
      return;
    }

    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const target = options[index];
      onChange(target.value, 'keyboard');
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex flex-nowrap items-center gap-1 overflow-x-auto snap-x snap-mandatory scroll-px-1 whitespace-nowrap p-1 rounded-xl border border-[#dfe8fb] bg-[#eff4ff] max-w-full ${className}`}
    >
      {options.map((option, index) => {
        const isSelected = option.value === value;
        return (
          <button
            key={option.value}
            ref={el => {
              buttonRefs.current[index] = el;
            }}
            id={`${idPrefix}-tab-${option.value}`}
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-controls={`${idPrefix}-panel-${option.value}`}
            tabIndex={isSelected ? 0 : -1}
            title={option.title}
            onClick={() => onChange(option.value, 'pointer')}
            onMouseEnter={() => onOptionIntent?.(option.value)}
            onFocus={() => onOptionIntent?.(option.value)}
            onKeyDown={e => handleKeyDown(e, index)}
            className={`relative snap-start shrink-0 whitespace-nowrap min-h-[34px] px-4 py-1.5 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
              isSelected
                ? 'text-indigo-600'
                : 'text-slate-600 hover:text-indigo-600 hover:bg-white/60'
            }`}
          >
            {isSelected &&
              (prefersReducedMotion ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-0 rounded-xl bg-white shadow-sm"
                />
              ) : (
                <motion.span
                  layoutId={`${idPrefix}-active-pill`}
                  aria-hidden="true"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                  className="absolute inset-0 rounded-xl bg-white shadow-sm"
                />
              ))}
            <span className="relative z-10 flex items-center justify-center gap-1.5">
              {option.icon}
              <span>{option.label}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
