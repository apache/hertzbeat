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

import { Button } from 'antd';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { LogExploreQuery } from '../model/explore-query';
import type { LogRow } from '../model/explore-signal-contract';
import { logBody, logServiceName } from '../model/explore-signal-model';
import { captureLogFinding, matchesFindingRecord, recordFindingSnapshot } from '../model/log-finding';
import { useLogFindingActions } from './log-finding-actions-context';
import { useLogFindingShortcut } from './use-log-finding-shortcut';
import styles from './explore-log-inspector.module.css';

function chosenText(buttons: HTMLElement | null) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return undefined;
  const range = selection.getRangeAt(0);
  const node = range.startContainer;
  const parent = node instanceof Element ? node : node.parentElement;
  const evidence = parent?.closest('[data-log-finding-text]');
  if (!evidence?.contains(range.endContainer) || !buttons?.closest('[role="dialog"]')?.contains(evidence))
    return undefined;
  return selection.toString() || undefined;
}

export function LogRecordFindingActions({
  query,
  timeWindow,
  row,
  recordSource,
  current
}: {
  query: LogExploreQuery;
  timeWindow: ExactTimeWindow;
  row: LogRow;
  recordSource: string | undefined;
  current: boolean;
}) {
  const actions = useLogFindingActions();
  const buttons = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const available = useMemo(() => matchesFindingRecord(row, recordSource), [row, recordSource]);
  const capture = () => {
    if (!actions || !current || actions.pending || !available || !recordSource) return;
    const excerpt = chosenText(buttons.current);
    const name = findingTitle(row, recordSource, excerpt, t('explore.signals.logs'));
    const cell = captureLogFinding(
      query,
      timeWindow,
      query.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      name,
      row,
      excerpt
    );
    if (cell) actions.capture(recordFindingSnapshot(cell, recordSource));
  };
  useLogFindingShortcut(actions && available && current && !actions.pending ? capture : undefined, buttons);
  if (!actions || !row.logRecordUid) return null;
  return (
    <div
      ref={buttons}
      className={styles.findingActions}
      onMouseDown={event => {
        if (chosenText(buttons.current)) event.preventDefault();
      }}
    >
      <Button size="small" disabled={!available || !current || actions.pending} onClick={capture}>
        {t('exploreFinding.add')}
      </Button>
    </div>
  );
}

function findingTitle(row: LogRow, recordSource: string, excerpt: string | undefined, fallback: string) {
  return excerpt?.trim() || logBody(row, recordSource)?.trim() || logServiceName(row) || fallback;
}
