import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Language, LOCALES } from '../../locales';

interface AdvancedSectionProps {
  language?: Language;
  title?: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}

export function AdvancedSection({
  language = 'en',
  title,
  description,
  children,
  className = ''
}: AdvancedSectionProps) {
  const t = LOCALES[language];
  const [open, setOpen] = useState(false);
  const heading = title ?? t['analytics.advanced.title'];

  return (
    <div
      className={`bg-white border border-gray-200 rounded-3xl shadow-sm overflow-hidden ${className}`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(prev => !prev)}
        className="w-full flex items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-slate-50/70 transition cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-4 h-4 text-indigo-600 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
          )}
          <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
            {heading}
          </span>
          {description && (
            <span className="text-[11px] text-slate-500 truncate hidden sm:inline">
              {description}
            </span>
          )}
        </div>
        <span className="text-[11px] font-bold text-indigo-600 shrink-0">
          {open ? t['analytics.advanced.hide'] : t['analytics.advanced.show']}
        </span>
      </button>

      {open && (
        <div className="p-5 pt-2 border-t border-slate-100 space-y-6">
          {children}
        </div>
      )}
    </div>
  );
}
