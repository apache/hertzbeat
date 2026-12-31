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

import { EyeOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';

import type { AlertRulePreviewState } from '../model/alert-rule-editor-evidence';
import { AlertRulePreviewEvidence } from './alert-rule-editor-evidence';

export function AlertRulePreviewAction({
  busy,
  logWindow = false,
  state,
  preview
}: {
  busy: boolean;
  logWindow?: boolean;
  state: AlertRulePreviewState;
  preview: () => unknown;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Button
        icon={<EyeOutlined aria-hidden="true" />}
        type="primary"
        loading={state.kind === 'loading'}
        disabled={busy}
        onClick={() => void preview()}
      >
        {t('alertRules.preview')}
      </Button>
      <AlertRulePreviewEvidence state={state} logWindow={logWindow} />
    </>
  );
}
