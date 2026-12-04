import React, { ComponentType, LazyExoticComponent, createElement } from 'react';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms);
  });
}

export async function importWithRetry<T>(
  importer: () => Promise<T>,
  retries = 2,
  baseDelayMs = 250
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await importer();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await wait(baseDelayMs * (attempt + 1));
      }
    }
  }
  throw lastError;
}

export function lazyWithRetry<P extends object>(
  importer: () => Promise<{ default: ComponentType<P> }>,
  retries = 2
): ComponentType<P> {
  let cached: LazyExoticComponent<ComponentType<P>> | null = null;

  const load = (): LazyExoticComponent<ComponentType<P>> => {
    if (!cached) {
      cached = React.lazy(() =>
        importWithRetry(importer, retries).catch((error: unknown) => {
          cached = null;
          throw error;
        })
      );
    }
    return cached;
  };

  const RetryableLazy: ComponentType<P> = (props: P) => {
    const LazyComponent = load() as ComponentType<P>;
    return createElement(LazyComponent, props);
  };

  return RetryableLazy;
}
