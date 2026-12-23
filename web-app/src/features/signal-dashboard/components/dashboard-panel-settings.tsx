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

import { useState, type ReactNode } from 'react';
import { Button, Input, Tabs } from 'antd';
import { useTranslation } from 'react-i18next';
import { parser as jsonParser } from '@lezer/json';
import { dashboardPanelSchema } from '@/platform/perses';
import type { PanelEditorProps } from '../model/signal-dashboard-view-model';
import styles from './dashboard-panel-settings.module.css';

type Props = PanelEditorProps & { invalidText?: string | undefined; children: ReactNode };

export function DashboardPanelSettings(props: Props) {
  const { disabled, invalidText, children } = props;
  const { t } = useTranslation();
  const [tab, setTab] = useState(invalidText === undefined ? 'settings' : 'json');
  const { text, error, edit, reset } = usePanelText(props);
  return (
    <Tabs
      size="small"
      activeKey={tab}
      onChange={setTab}
      items={[
        { key: 'settings', label: t('signalDashboard.panelSettings'), disabled: !!error, children },
        {
          key: 'json',
          label: 'JSON',
          children: (
            <div className={styles.jsonField}>
              <Input.TextArea
                aria-label={t('signalDashboard.panelJson')}
                value={text}
                onChange={event => edit(event.target.value)}
                readOnly={disabled}
                spellCheck={false}
                aria-invalid={!!error}
                rows={20}
              />
              {error && <div role="alert">{error}</div>}
              {error && (
                <Button disabled={disabled} onClick={reset}>
                  {t('common.reset')}
                </Button>
              )}
            </div>
          )
        }
      ]}
    />
  );
}

function usePanelText({ document, panelId, update, invalidText }: Props) {
  const { t } = useTranslation();
  const panel = document.spec.panels[panelId]!;
  const [draft, setDraft] = useState<{ text: string; panel: typeof panel }>();
  const text = invalidText ?? (draft?.panel === panel ? draft.text : JSON.stringify(panel, null, 2));
  const error = invalidText === undefined && draft?.panel !== panel ? '' : readPanel(text, t).error;
  function edit(value: string) {
    const result = readPanel(value, t);
    const parsed = result.panel;
    if (!parsed) {
      setDraft({ text: value, panel });
      update(document, { id: panelId, invalidText: value });
      return;
    }
    setDraft({ text: value, panel: parsed });
    update(
      {
        ...document,
        spec: { ...document.spec, panels: { ...document.spec.panels, [panelId]: parsed } }
      },
      { id: panelId, invalidText: undefined }
    );
  }
  return {
    text,
    error,
    edit,
    reset: () => {
      setDraft(undefined);
      update(document, { id: panelId, invalidText: undefined });
    }
  };
}

function readPanel(text: string, t: ReturnType<typeof useTranslation>['t']) {
  try {
    const result = dashboardPanelSchema.safeParse(JSON.parse(text));
    if (result.success)
      return { panel: result.data as PanelEditorProps['document']['spec']['panels'][string], error: '' };
    const issue = result.error.issues[0]!;
    return { error: issue.path.join('.') + ' ' + issue.message };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return {
      error:
        e instanceof SyntaxError
          ? t('signalDashboard.jsonError', { ...jsonErrorLocation(text, message), message })
          : message
    };
  }
}

function jsonErrorLocation(text: string, message: string) {
  const position = / at position (\d+)(?: \(line \d+ column \d+\))?$/u.exec(message);
  const offset = position ? Number(position[1]) : firstInvalidJsonToken(text);
  const lines = text.slice(0, offset).split(/\r\n?|\n/u);
  return { line: lines.length, column: (lines.at(-1)?.length ?? 0) + 1 };
}

function firstInvalidJsonToken(text: string) {
  const cursor = jsonParser.parse(text).cursor();
  do {
    if (cursor.type.isError) return cursor.from;
  } while (cursor.next());
  return text.length;
}
