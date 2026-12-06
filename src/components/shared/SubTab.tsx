import React from 'react';

export function SubTab({
  active,
  onClick,
  label
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-6 py-2 rounded-xl text-sm font-semibold transition-all duration-200 ${
        active ? 'bg-[#F8F9FA] text-indigo-600 shadow-inner' : 'text-gray-400 hover:text-gray-600'
      }`}
    >
      {label}
    </button>
  );
}
