import { useEffect, useMemo, useState, type SetStateAction } from 'react';
import type { UserLike } from '../rules/permissions';
import {
  isSelfTestLocation, itemForLegacyTab, mcpConnectionHash, mcpConnectionItemId, resolveNavigation, selfTestItemId,
  selfTestUrlSelection, urlNavigationSelection, visibleNavigation, workspaceUrl
} from './navigation';

export function useWorkspaceNavigation(user: UserLike) {
  const groups = useMemo(() => visibleNavigation(user), [user]);
  const [selectionId, setSelectionId] = useState(() =>
    (typeof window !== 'undefined' ? urlNavigationSelection(window.location) : undefined) ?? 'dashboard'
  );
  const selection = resolveNavigation(groups, selectionId);
  const { activeTab, activeNavItem } = selection;

  if (selectionId !== selection.selectionId) {
    setSelectionId(selection.selectionId);
  }

  useEffect(() => {
    const onHistoryChange = () => {
      const selection = urlNavigationSelection(window.location);
      setSelectionId(current => selection ??
        ([selfTestItemId, selfTestUrlSelection, mcpConnectionItemId].includes(current) ? 'dashboard' : current));
    };
    window.addEventListener('popstate', onHistoryChange);
    window.addEventListener('hashchange', onHistoryChange);
    return () => {
      window.removeEventListener('popstate', onHistoryChange);
      window.removeEventListener('hashchange', onHistoryChange);
    };
  }, []);

  useEffect(() => {
    if ((activeTab !== 'self_test' && isSelfTestLocation(window.location)) ||
        (activeTab !== 'mcp_connection' && window.location.hash === mcpConnectionHash)) {
      window.history.replaceState(null, '', workspaceUrl(window.location));
    }
  }, [activeTab]);

  const setActiveTab = (action: SetStateAction<string>) => {
    if (typeof action === 'string') {
      handleTabChange(action);
      return;
    }
    setSelectionId(current => {
      const tab = action(resolveNavigation(groups, current).activeTab);
      return itemForLegacyTab(groups, tab)?.id ?? 'dashboard';
    });
  };

  const selectNavItem = (id: string) => {
    const next = resolveNavigation(groups, id);
    if (next.selectionId !== id || !next.activeNavItem) {
      console.warn('Unavailable sidebar item:', id);
    }
    setSelectionId(next.activeNavItem?.id ?? 'dashboard');

    if (typeof window === 'undefined') return;
    const onSelfTest = isSelfTestLocation(window.location);
    if (next.activeNavItem?.id === selfTestItemId && !onSelfTest) {
      window.history.pushState(null, '', '/self-test');
    } else if (next.activeNavItem?.id === mcpConnectionItemId && window.location.hash !== mcpConnectionHash) {
      const { pathname, search } = window.location;
      window.history.pushState(null, '', workspaceUrl({ pathname, search, hash: mcpConnectionHash }) + mcpConnectionHash);
    } else if (next.activeNavItem?.id !== selfTestItemId && next.activeNavItem?.id !== mcpConnectionItemId &&
        (onSelfTest || window.location.hash === mcpConnectionHash)) {
      window.history.pushState(null, '', workspaceUrl(window.location));
    }
  };

  function handleTabChange(tab: string) {
    const item = itemForLegacyTab(groups, tab);
    if (!item) console.warn('Unavailable legacy navigation target:', tab);
    selectNavItem(item?.id ?? 'dashboard');
  }

  return { activeTab, activeNavItem, groups, setActiveTab, handleTabChange, selectNavItem };
}
