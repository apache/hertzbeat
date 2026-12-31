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

import { traceServiceColor, type TracePaletteMode } from './trace-service-color';
export type { TracePaletteMode } from './trace-service-color';
import styles from './trace-analytics-table.module.css';
export function TracePaletteMark({ value, mode }: { value: string | null; mode: TracePaletteMode | undefined }) {
  if (!value || !mode) return null;
  const color = traceServiceColor(value, mode);
  return <span aria-hidden="true" className={styles.mark} style={{ backgroundColor: color }} />;
}

export function TraceServiceLabel({ value, mode }: { value: string | null; mode?: TracePaletteMode | undefined }) {
  return (
    <span title={value ?? undefined}>
      <TracePaletteMark value={value} mode={mode} />
      {value ?? '—'}
    </span>
  );
}
