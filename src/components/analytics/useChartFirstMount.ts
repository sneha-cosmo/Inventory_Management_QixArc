import { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';

// In-memory session cache (no localStorage) so charts animate once on first mount only
const animatedChartKeys = new Set<string>();

export function useChartFirstMount(chartKey: string): boolean {
  const prefersReducedMotion = useReducedMotion();
  const [shouldAnimate] = useState<boolean>(() => !animatedChartKeys.has(chartKey));

  useEffect(() => {
    animatedChartKeys.add(chartKey);
  }, [chartKey]);

  return !prefersReducedMotion && shouldAnimate;
}
