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

import { rangePickerClassName, rangePickerPopup } from '@/shared/time/range-picker';
import type { Dayjs } from 'dayjs';
import { DatePicker } from 'antd';
import type { ExploreTimeControlProps } from './explore-time-control-contract';
import { wallRange, type useTimeEditor } from './use-explore-time-editor';
import { metricDayMs } from '@/shared/time/metric-calendar-range';
import { TimePresets } from './explore-time-presets';
import styles from './explore-time-control.module.css';

export function TimeEditorPicker({
  query,
  t,
  zone,
  editor
}: Pick<ExploreTimeControlProps, 'query' | 't'> & {
  zone: string;
  editor: ReturnType<typeof useTimeEditor>;
}) {
  const fractional = query.start != null && query.end != null && (query.start % 1000 !== 0 || query.end % 1000 !== 0);
  const seconds = 'YYYY-MM-DD HH:mm:ss';
  const milliseconds = `${seconds}.SSS`;
  return (
    <DatePicker.RangePicker
      key={`${editor.visible.from}/${editor.visible.to}/${editor.reset}`}
      {...rangePickerPopup}
      aria-label={t('explore.timeRange')}
      aria-invalid={editor.error}
      className={rangePickerClassName(styles.picker)}
      format={fractional ? [milliseconds, seconds] : [seconds, milliseconds]}
      showTime={{ format: 'HH:mm:ss' }}
      disabledDate={(current, info) => outsideWindow(current, info.from, editor.maximum)}
      needConfirm={false}
      allowClear={false}
      preserveInvalidOnBlur
      status={editor.error ? 'error' : ''}
      defaultValue={wallRange(editor.visible, zone)}
      open={editor.open}
      onOpenChange={next => {
        if (next && !editor.open) editor.openEditor();
        if (!next) editor.close();
      }}
      onCalendarChange={(range, _, info) => editor.range.calendarChange(range, info.range)}
      onFocus={(_, info) => {
        if (info.range) editor.range.setActive(info.range);
      }}
      onKeyDown={event => {
        if (event.key === 'Escape' && editor.open) event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      renderExtraFooter={() => (
        <TimePresets
          query={query}
          t={t}
          zone={zone}
          choose={editor.preset}
          cancel={editor.close}
          apply={editor.apply}
          error={editor.error}
          maximum={editor.maximum}
        />
      )}
    />
  );
}

function outsideWindow(current: Dayjs, from: Dayjs | undefined, maximum: number) {
  if (!from) return false;
  const days = Math.abs(current.startOf('day').diff(from.startOf('day'), 'day'));
  return days > Math.ceil(maximum / metricDayMs);
}
