/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
const quickGraphKey = 'quick-graph';
export const QUICK_GRAPH_TITLE_LIMIT = 120;

export function quickGraphHash(title: string) {
  return '#' + new URLSearchParams({ [quickGraphKey]: title.trim() }).toString();
}

export function readQuickGraphTitle(hash: string) {
  if (!hash.startsWith('#')) return undefined;
  const params = new URLSearchParams(hash.slice(1));
  const title = params.get(quickGraphKey);
  return title !== null && title.length <= QUICK_GRAPH_TITLE_LIMIT ? title : undefined;
}
