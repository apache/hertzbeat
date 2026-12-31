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

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { NormalizationPolicy } from '../model/otlp-normalization';
import { NormalizationRuleEditor, type PolicyRule } from './normalization-rule-editor';
import { NormalizationRuleTabs } from './normalization-rule-list';

export function NormalizationRuleBody({
  draft,
  busy,
  editor,
  edit,
  change,
  overrides,
  tab,
  setTab
}: {
  overrides: ReactNode;
  tab: string;
  setTab: (tab: string) => void;
  draft: NormalizationPolicy;
  busy: boolean;
  editor: PolicyRule | undefined;
  edit: (rule: PolicyRule | undefined) => void;
  change: (policy: NormalizationPolicy) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {tab !== 'integrations' && <p>{t('otlpNormalization.intakeHelp')}</p>}
      <NormalizationRuleTabs
        policy={draft}
        disabled={busy || Boolean(editor)}
        edit={edit}
        change={change}
        overrides={overrides}
        onTabChange={setTab}
      />
      {editor && (
        <NormalizationRuleEditor
          key={editor.id}
          initial={editor}
          cancel={() => edit(undefined)}
          apply={rule => {
            change(
              'kind' in rule
                ? { ...draft, rules: upsert(draft.rules, rule) }
                : { ...draft, tagRules: upsert(draft.tagRules, rule) }
            );
            edit(undefined);
          }}
        />
      )}
    </>
  );
}

function upsert<Rule extends PolicyRule>(rules: Rule[], rule: Rule) {
  return rules.some(existing => existing.id === rule.id)
    ? rules.map(existing => (existing.id === rule.id ? rule : existing))
    : [...rules, rule];
}
