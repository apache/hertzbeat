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

import { Input, Typography } from 'antd';
import { AlertRuleSqlEditor } from './alert-rule-sql-editor';
import { useTranslation } from 'react-i18next';
import {
  alertRuleExpressionLimit,
  boundMetricProvider,
  usesMetricWindow,
  type AlertRuleDraft
} from '../model/alert-rule-draft-contract';

type Props = {
  draft: AlertRuleDraft;
  busy: boolean;
  invalid: boolean;
  update: (patch: Partial<AlertRuleDraft>) => void;
};

export function AlertRuleQueryInput({ draft, busy, invalid, update }: Props) {
  const { t } = useTranslation();
  const periodic = draft.kind === 'periodic';
  const provider = boundMetricProvider(draft);
  const annotations = draft.annotations ?? {};
  if (periodic && draft.dataType === 'log') {
    return (
      <AlertRuleSqlEditor
        ariaLabel={t('alertRules.expression')}
        disabled={busy}
        invalid={invalid}
        value={draft.expr}
        onChange={expr => update({ expr })}
      />
    );
  }
  return (
    <>
      <Input.TextArea
        aria-invalid={invalid}
        aria-label={t('alertRules.expression')}
        disabled={busy}
        maxLength={periodic && draft.dataType !== 'metric' ? 100 : alertRuleExpressionLimit(draft)}
        placeholder={periodic && !usesMetricWindow(draft) ? t('alertRules.query.promqlPlaceholder') : undefined}
        required
        rows={periodic ? 3 : 4}
        showCount={periodic ? { formatter: ({ count, maxLength }) => `${count}/${maxLength}` } : false}
        value={draft.expr}
        onChange={event => update({ expr: event.target.value })}
      />
      {provider && (
        <Typography.Text type="secondary">
          {[
            annotations.hertzbeat_metric_source === 'self' && t('exploreSource.self'),
            provider,
            annotations.hertzbeat_metric_unit
          ]
            .filter(Boolean)
            .join(' · ')}
        </Typography.Text>
      )}
    </>
  );
}
