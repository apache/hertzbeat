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
import { Button, Dropdown } from 'antd';
import { useTranslation } from 'react-i18next';
import { buildInspectionRecordingPath } from '@/shared/navigation/app-paths';
import type { RecordingTabView } from '../model/recording-tab';

export function RecordingRetainedSources({
  state,
  onReopen
}: {
  state: RecordingTabView;
  onReopen: (path: string) => void;
}) {
  const { t } = useTranslation();
  const values = state.retained?.filter(value => value.id !== state.candidate?.id) ?? [];
  if (!values.length) return null;
  return (
    <Dropdown
      menu={{
        items: values.map(value => ({
          key: value.id,
          label: t('inspection.recorder.retainedRun', { run: value.runId.slice(0, 8) }),
          onClick: () => onReopen(buildInspectionRecordingPath(value.id))
        }))
      }}
    >
      <Button>{t('inspection.recorder.retainedRecordings')}</Button>
    </Dropdown>
  );
}
