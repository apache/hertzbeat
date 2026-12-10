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
import { Checkbox, InputNumber } from 'antd';
import { useTranslation } from 'react-i18next';
import { stopCanvasEvent } from './node-field-values';
export function ScheduleNodeFields({
  data,
  update
}: {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  return (
    <div onMouseDown={stopCanvasEvent} onClick={stopCanvasEvent}>
      <Checkbox
        checked={data.scheduleEnabled === true}
        onChange={event => update({ scheduleEnabled: event.target.checked })}
      >
        {t('inspection.schedule.enabled')}
      </Checkbox>
      <InputNumber
        aria-label={t('inspection.schedule.interval')}
        min={60}
        max={2592000}
        value={Number(data.intervalSeconds ?? 60)}
        onChange={value => update({ intervalSeconds: value ?? 60 })}
        addonAfter={t('inspection.schedule.seconds')}
      />
      <p>{t('inspection.schedule.hint')}</p>
    </div>
  );
}
