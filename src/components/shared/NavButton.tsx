import React from 'react';

export function NavButton({
  active,
  onClick,
  icon,
  label
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className="inv-nav-link"
    >
      {icon}
      <span className="font-medium text-sm">{label}</span>
    </button>
  );
}
