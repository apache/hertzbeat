/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { ClockCircleOutlined, DownOutlined } from '@ant-design/icons';
import { Button, Popover, type GetRef } from 'antd';
import { useEffect, useRef, useState, type ReactNode, type KeyboardEvent } from 'react';
import { formatShortLocalTimeRange } from '@/shared/time';
import { ExploreTimeControl } from './explore-time-control';
import type { ExploreTimeControlProps } from './explore-time-control-contract';
import styles from './explore-signal-time-toolbar.module.css';

export function ExploreCompactTimeControl(props: ExploreTimeControlProps & { children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<GetRef<typeof Button>>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && document.activeElement === trigger.current) dialog.current?.focus({ preventScroll: true });
  }, [open]);
  const finish = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const closeOnEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (!open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  };
  const { query, t } = props;
  const { label, title } = rangeLabel(query, t);
  return (
    <Popover
      trigger="click"
      placement="bottomRight"
      align={{ overflow: { shiftX: true, adjustX: true, adjustY: true } }}
      open={open}
      onOpenChange={setOpen}
      content={
        <div
          ref={dialog}
          tabIndex={-1}
          className={styles.timeEditor}
          role="dialog"
          aria-label={t('explore.timeRange')}
          onKeyDown={closeOnEscape}
        >
          <ExploreTimeControl {...props} onRangeApplied={finish} />
          {props.children}
        </div>
      }
    >
      <Button
        ref={trigger}
        aria-label={t('explore.timeRange')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onKeyDown={closeOnEscape}
        title={title}
        icon={<ClockCircleOutlined />}
      >
        {label}
        <DownOutlined aria-hidden />
      </Button>
    </Popover>
  );
}

function rangeLabel(query: ExploreTimeControlProps['query'], t: ExploreTimeControlProps['t']) {
  const zone = query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { start, end } = query;
  const exact = start != null && end != null;
  const label = exact
    ? formatShortLocalTimeRange(start, end, { timeZone: zone })
    : t(`explore.timeRanges.${query.timeRange}`);
  const title = exact ? formatShortLocalTimeRange(start, end, { date: true, timeZone: zone }) : label;
  return { label, title };
}
