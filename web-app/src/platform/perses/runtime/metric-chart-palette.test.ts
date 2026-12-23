/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import { expect, it } from 'vitest';
import { getContrastRatio } from '@mui/material/styles';
import { createHertzBeatPersesTheme } from './hertzbeat-perses-theme';
import { createHertzBeatChartsTheme } from './hertzbeat-perses-charts-theme';

it.each(['default', 'dark'] as const)('preserves tag colors in %s when a series changes position or chart', mode => {
  const theme = createHertzBeatPersesTheme(mode, true, 'workbench');
  const rows = Array.from({ length: 16 }, (_, i) => ({
    name: 'level',
    labels: { rack: 'rack-' + String.fromCharCode(97 + i), __name__: 'level' },
    values: []
  }));
  const colors = (lines: typeof rows) =>
    createHertzBeatChartsTheme(theme, false, false, undefined, 'workbench', lines).echartsTheme.color as string[];
  const all = colors(rows);
  expect(new Set(all).size).toBe(16);
  expect(colors([rows[12]!, rows[3]!])).toEqual([all[12], all[3]]);
  expect(
    colors([{ ...rows[3]!, name: 'latency', labels: { __name__: 'latency', rack: rows[3]!.labels.rack } }])
  ).toEqual([all[3]]);
  for (const color of all) expect(getContrastRatio(theme.palette.background.paper, color)).toBeGreaterThanOrEqual(3);
});

it('keeps the same color for equivalent collations when tag order changes', () => {
  const theme = createHertzBeatPersesTheme('default', true, 'workbench');
  const labels = { '\u00e9': 'west', 'e\u0301': 'b1' };
  const ordered = [labels, Object.fromEntries(Object.entries(labels).reverse())];
  const series = ordered.map(tags => ({ name: 'level', labels: tags, values: [] }));
  const colors = createHertzBeatChartsTheme(theme, false, false, undefined, 'workbench', series).echartsTheme
    .color as string[];
  expect(colors[1]).toBe(colors[0]);
});
