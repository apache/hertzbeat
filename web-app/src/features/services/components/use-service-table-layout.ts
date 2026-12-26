/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { useState } from 'react';
import { Grid, theme } from 'antd';

export const minServiceColumnWidth = 64;
export const maxServiceColumnWidth = 560;

// Ant subscribes after the first render. A cached ranking must mount in its final layout
// so replacing the desktop table with a compact table cannot discard restored focus.
export function useNarrowServiceTable() {
  const { token } = theme.useToken();
  const { sm } = Grid.useBreakpoint();
  return sm === undefined ? typeof window !== 'undefined' && window.innerWidth < token.screenSM : !sm;
}

export function useServiceTableLayout() {
  const [allColumns, setAllColumns] = useState(false);
  const [order, setOrder] = useState<string[]>([]);
  const [widths, setWidths] = useState<Record<string, number>>({});
  const move = (keys: string[], source: string, target: string, after: boolean) => {
    if (source === target || !keys.includes(source) || !keys.includes(target)) return;
    const next = keys.filter(key => key !== source);
    next.splice(next.indexOf(target) + Number(after), 0, source);
    setOrder(next);
  };
  const resize = (key: string, width: number) => {
    const bounded = Math.min(maxServiceColumnWidth, Math.max(minServiceColumnWidth, Math.round(width)));
    setWidths(previous => ({ ...previous, [key]: bounded }));
  };
  const reset = () => {
    setOrder([]);
    setWidths({});
  };
  return { allColumns, setAllColumns, order, widths, move, resize, reset };
}

export type ServiceTableLayout = ReturnType<typeof useServiceTableLayout>;
