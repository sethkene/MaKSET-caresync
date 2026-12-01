import React from 'react';
import { Info } from 'lucide-react';
import { DateRangeFilter } from '../../utils/adminSelectors';

export const SampleDataNotice: React.FC<{ scopeLabel: string }> = ({ scopeLabel }) => (
  <div className="flex items-start gap-2.5 rounded-xl border border-[#C6DED0] dark:border-[#254434] bg-[#E6F3EC] dark:bg-[#152A1F] px-4 py-3 text-xs text-[#0B5D34] dark:text-[#39C27A]">
    <Info className="mt-0.5 h-4 w-4 shrink-0" />
    <span>
      <strong>Frontend Demonstration Preview ({scopeLabel}):</strong> Multi-facility and aggregate
      statistics combine sample demonstration baselines with local device records pending MTN Cloud
      backend integration.
    </span>
  </div>
);

export const DateRangeSelector: React.FC<{
  value: DateRangeFilter;
  onChange: (v: DateRangeFilter) => void;
}> = ({ value, onChange }) => {
  const options: { id: DateRangeFilter; label: string }[] = [
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
    { id: '90d', label: 'Last 90 days' },
    { id: 'all', label: 'All cycle' },
  ];

  return (
    <div className="inline-flex items-center gap-1 rounded-xl border border-[#D9E3DD] dark:border-[#26382E] bg-white dark:bg-[#15221B] p-1">
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => onChange(opt.id)}
          className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition whitespace-nowrap shrink-0 ${
            value === opt.id
              ? 'bg-[#0B5D34] text-white'
              : 'text-[#5D6E64] dark:text-[#98AEA1] hover:text-[#13221A] dark:hover:text-[#EAF2ED]'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
};

export const StatTile: React.FC<{
  label: string;
  value: string | number;
  sublabel?: string;
  tone?: 'default' | 'alert' | 'warn';
}> = ({ label, value, sublabel, tone = 'default' }) => {
  const valColor =
    tone === 'alert'
      ? 'text-[#C62828] dark:text-rose-400'
      : tone === 'warn'
        ? 'text-[#8A5A00] dark:text-amber-300'
        : 'text-[#0B5D34] dark:text-[#39C27A]';

  return (
    <div className="rounded-xl border border-[#E3ECE6] dark:border-[#24352B] bg-[#F7FAF8] dark:bg-[#192820] p-4">
      <div className={`font-display text-2xl font-extrabold tabular-nums ${valColor}`}>
        {typeof value === 'number' ? value.toLocaleString() : value}
      </div>
      <div className="mt-0.5 text-xs font-semibold text-[#13221A] dark:text-[#EAF2ED]">{label}</div>
      {sublabel && (
        <div className="mt-0.5 text-[11px] text-[#5D6E64] dark:text-[#98AEA1]">{sublabel}</div>
      )}
    </div>
  );
};

export const TrendBarChart: React.FC<{
  title: string;
  subtitle?: string;
  items: { label: string; value: number }[];
}> = ({ title, subtitle, items }) => {
  const maxVal = Math.max(...items.map((i) => i.value), 1);

  return (
    <div className="rounded-2xl border border-[#D9E3DD] dark:border-[#24352B] bg-white dark:bg-[#15221B] p-5">
      <div>
        <h3 className="font-display text-sm font-bold text-[#0B5D34] dark:text-[#39C27A]">
          {title}
        </h3>
        {subtitle && (
          <p className="mt-0.5 text-xs text-[#5D6E64] dark:text-[#98AEA1]">{subtitle}</p>
        )}
      </div>
      <div className="mt-6 flex h-36 items-end gap-3">
        {items.map((item) => {
          const pct = Math.max(8, Math.round((item.value / maxVal) * 100));
          return (
            <div
              key={item.label}
              className="flex h-full flex-1 flex-col items-center justify-end gap-1.5"
            >
              <span className="text-[11px] font-bold tabular-nums text-[#5D6E64] dark:text-[#98AEA1]">
                {item.value.toLocaleString()}
              </span>
              <div
                className="w-full rounded-t-lg bg-[#0B5D34] dark:bg-[#2EB872] transition-all"
                style={{ height: `${pct}%` }}
              />
              <span className="text-xs font-semibold text-[#5D6E64] dark:text-[#98AEA1]">
                {item.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ClassificationText: React.FC<{
  classification: 'Suspected' | 'Confirmed' | 'Probable' | 'Ruled Out';
}> = ({ classification }) => {
  if (classification === 'Confirmed') {
    return (
      <span className="font-bold text-[#C62828] dark:text-rose-400 whitespace-nowrap">
        Confirmed Case
      </span>
    );
  }
  if (classification === 'Suspected') {
    return (
      <span className="font-bold text-[#8A5A00] dark:text-amber-300 whitespace-nowrap">
        Suspected Case
      </span>
    );
  }
  if (classification === 'Probable') {
    return (
      <span className="font-bold text-[#B45309] dark:text-orange-300 whitespace-nowrap">
        Probable Case
      </span>
    );
  }
  return (
    <span className="font-semibold text-[#5D6E64] dark:text-[#98AEA1] whitespace-nowrap">
      Ruled Out
    </span>
  );
};
