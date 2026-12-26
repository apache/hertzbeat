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

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
import { followsDashboardMonitor } from '../model/signal-dashboard-authoring';
import { DashboardMonitorPicker } from './dashboard-monitor-picker';
export function DashboardSelectorSetting({
  document,
  disabled,
  update
}: {
  document: HertzBeatDashboardDocument;
  disabled: boolean;
  update: (change: (next: HertzBeatDashboardDocument) => void) => void;
}) {
  const { t } = useTranslation();
  const follows = Object.values(document.spec.panels).some(followsDashboardMonitor);
  return (
    <>
      <DashboardMonitorPicker
        label={t('signalDashboard.native.defaultMonitor')}
        disabled={disabled}
        app={follows ? document.spec.monitorSelector?.app : undefined}
        ids={document.spec.monitorSelector ? [document.spec.monitorSelector.defaultId] : []}
        onChange={([target]) => {
          if (target)
            update(next => {
              next.spec.monitorSelector = { app: target.app, defaultId: target.id };
            });
        }}
      />

      {document.spec.monitorSelector && !follows && (
        <Button
          onClick={() =>
            update(next => {
              delete next.spec.monitorSelector;
            })
          }
        >
          {t('signalDashboard.native.removeSelector')}
        </Button>
      )}
    </>
  );
}
