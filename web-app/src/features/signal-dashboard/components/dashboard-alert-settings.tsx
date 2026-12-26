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

import { Checkbox } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
type Props = {
  document: HertzBeatDashboardDocument;
  disabled: boolean;
  update: (change: (next: HertzBeatDashboardDocument) => void) => void;
};

export function AlertEvents({ document, update, disabled }: Props) {
  const { t } = useTranslation();
  return (
    <Checkbox
      disabled={disabled}
      checked={Boolean(document.spec.annotations?.length)}
      onChange={event =>
        update(next => {
          if (event.target.checked)
            next.spec.annotations = [
              {
                display: { name: t('signalDashboard.alertEvents') },
                plugin: { kind: 'HertzBeatAlertEvents', spec: {} }
              }
            ];
          else delete next.spec.annotations;
        })
      }
    >
      {t('signalDashboard.alertEvents')}
    </Checkbox>
  );
}
