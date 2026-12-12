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
import { Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { authoringDiff, authoringNodeLabel, type AuthoringDraft, type AuthoringProposal } from '../model/authoring';
export function AuthoringChanges({ base, proposal }: { base: AuthoringDraft; proposal: AuthoringProposal }) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('inspection.authoring.review')}>
      <Typography.Text>{t('inspection.authoring.review')}</Typography.Text>
      <ul className="inspection-flow__changes">
        {authoringDiff(base, proposal).map(row => (
          <li key={row.key}>
            <strong>
              {authoringNodeLabel(
                base.canvas.nodes.find(node => node.id === row.nodeId),
                t
              )}
            </strong>
            <div>{t(`inspection.authoring.fields.${row.field}`)}</div>
            <dl>
              <dt>{t('inspection.authoring.before')}</dt>
              <dd>{displayValue(row.before)}</dd>
              <dt>{t('inspection.authoring.after')}</dt>
              <dd>
                {row.field === 'insert' ? t(`inspection.node.${displayValue(row.after)}`) : displayValue(row.after)}
              </dd>
            </dl>
          </li>
        ))}
      </ul>
    </section>
  );
}

function displayValue(value: unknown) {
  return typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '');
}
