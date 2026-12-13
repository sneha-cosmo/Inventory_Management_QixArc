import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { NavButton } from '../components/shared/NavButton';
import { LOCALES, type Language } from '../locales';
import { isGroupExpanded, toggleNavigationGroup, type NavigationGroup, type NavigationItem } from './navigation';

export function WorkspaceNavigation({ groups, activeNavItem, language, onSelect }: {
  groups: readonly NavigationGroup[];
  activeNavItem?: NavigationItem;
  language: Language;
  onSelect: (id: string) => void;
}) {
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);
  const activeGroup = groups.find(group => group.items.some(item => item.id === activeNavItem?.id))?.id;
  const t = LOCALES[language];

  return (
    <nav className="inv-navigation" aria-label={t['nav.label']}>
      <ul role="list">
        {groups.map(group => {
          const open = isGroupExpanded(group.id, activeGroup, expandedGroup);
          const pinned = group.id === activeGroup;
          const controls = 'inv-nav-' + group.id;
          return (
            <li className="inv-nav-section" key={group.id}>
              <button type="button" className="inv-nav-parent" aria-expanded={open} aria-controls={controls}
                aria-disabled={pinned || undefined}
                onClick={() => setExpandedGroup(current => toggleNavigationGroup(group.id, activeGroup, current))}>
                <span>{t[group.label]}</span>
                <ChevronDown aria-hidden="true" />
              </button>
              <ul id={controls} className="inv-nav-children" role="list" hidden={!open}>
                {group.items.map(item => (
                  <li key={item.id} data-nav-item={item.id}>
                    <NavButton active={item.id === activeNavItem?.id} label={t[item.label]}
                      icon={<item.icon aria-hidden="true" />}
                      onClick={() => {
                        setExpandedGroup(null);
                        onSelect(item.id);
                      }} />
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
