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
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import type { LogRow } from '../model/explore-signal-contract';
import { useLogCalculatedFromField } from './explore-log-calculated-from-field-context';
import { useExtractionSelection } from './use-extraction-selection';
import styles from './explore-log-tap-to-parse.module.css';

export function LogTapToParse({ row, current }: { row: LogRow; current: boolean }) {
  const editor = useLogCalculatedFromField();
  const sample = row.body;
  if (!editor?.enabled || editor.request || !current || typeof sample !== 'string' || !sample.trim()) return null;
  return (
    <TapActions
      key={row.logRecordUid ?? sample}
      sample={sample}
      open={range =>
        editor.open({
          field: { id: 'builtin:body', source: 'builtin', key: 'body' },
          row,
          sample,
          extractionSelection: range
        })
      }
    />
  );
}

function TapActions({
  sample,
  open
}: {
  sample: string;
  open: (range: { start: number; end: number } | null) => void;
}) {
  const { t } = useTranslation();
  const { anchor, selection } = useExtractionSelection(sample);
  const selected = selection && selection !== 'invalid' ? selection : undefined;
  const activate = () => {
    if (selection !== 'invalid') open(selected?.range ?? null);
  };
  const preserve = (event: React.MouseEvent) => {
    if (selected) event.preventDefault();
  };
  return (
    <span ref={anchor}>
      <Button size="small" disabled={selection === 'invalid'} onMouseDown={preserve} onClick={activate}>
        {t('explore.logCalculatedV2.tapToParse')}
      </Button>
      {selected &&
        createPortal(
          <Button
            size="small"
            className={styles.selectionAction ?? ''}
            style={{ left: selected.left, top: selected.top }}
            onMouseDown={preserve}
            onClick={activate}
          >
            {t('explore.logCalculatedV2.extractSelection')}
          </Button>,
          document.body
        )}
    </span>
  );
}
