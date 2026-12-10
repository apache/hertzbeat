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
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deleteDomainRule, domainPolicyFailure, loadDomainRules, saveDomainRule } from '../api/domain-policy-api';
import { canonicalDomainOrigin, domainRuleRows } from '../model/domain-policy';
import type { DomainRuleEditor, DomainRulesView } from '../model/domain-policy';
import { domainPolicyQueryKeys } from '../model/domain-policy-query-keys';
import { useDomainPolicyAccess } from './use-domain-policy-access';
import { useDomainOperation } from './use-domain-operation';

export function useDomainRules(): DomainRulesView {
  const access = useDomainPolicyAccess();
  const queryKey = domainPolicyQueryKeys.rules(access.identity);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadDomainRules(signal),
    enabled: access.canUse,
    retry: false,
    staleTime: 0,
    gcTime: 0
  });
  const client = useQueryClient();
  const operation = useDomainOperation(access.identity);
  const scope = operation.scope;
  const [editing, setEditing] = useState<{ scope: typeof scope; value: DomainRuleEditor }>();
  const editor = editing?.scope === scope && access.canUse ? editing.value : undefined;
  const queryFailure = query.error ? domainPolicyFailure(query.error) : undefined;
  const failure = queryFailure?.kind === 'permission' ? queryFailure : (operation.failure ?? queryFailure);
  const kind = rulesKind(access, query, failure);
  const reconcile = () => {
    if (access.canUse && operation.isCurrent()) void query.refetch();
  };
  const refresh = () => {
    if (operation.failure?.kind === 'permission') operation.report();
    reconcile();
  };
  return domainRulesView({
    access,
    scope,
    query,
    queryKey,
    client,
    operation,
    editor,
    setEditing,
    failure,
    kind,
    refresh,
    reconcile
  });
}

function rulesKind(
  access: ReturnType<typeof useDomainPolicyAccess>,
  query: RulesContext['query'],
  failure: DomainRulesView['error']
): DomainRulesView['kind'] {
  if (access.loading || (access.canUse && query.isPending)) return 'loading';
  if (!access.canUse || failure?.kind === 'permission') return 'permission';
  if (!query.data) return 'error';
  return Object.keys(query.data.origins).length ? 'ready' : 'empty';
}

type RulesContext = {
  access: ReturnType<typeof useDomainPolicyAccess>;
  scope: { identity: string };
  query: ReturnType<typeof useQuery<Awaited<ReturnType<typeof loadDomainRules>>>>;
  queryKey: ReturnType<typeof domainPolicyQueryKeys.rules>;
  client: ReturnType<typeof useQueryClient>;
  operation: ReturnType<typeof useDomainOperation>;
  editor: DomainRuleEditor | undefined;
  setEditing: (value: { scope: { identity: string }; value: DomainRuleEditor } | undefined) => void;
  failure: DomainRulesView['error'];
  kind: DomainRulesView['kind'];
  refresh: () => void;
  reconcile: () => void;
};
function domainRulesView(context: RulesContext): DomainRulesView {
  const { access, query, operation, editor, failure, kind, refresh } = context;
  const allowed = access.canUse && failure?.kind !== 'permission';
  const confirmed = (rules: Awaited<ReturnType<typeof loadDomainRules>>) => {
    void context.client.cancelQueries({ queryKey: context.queryKey, exact: true });
    context.client.setQueryData(context.queryKey, rules);
    context.setEditing(undefined);
  };
  return {
    kind,
    rows: allowed && query.data ? domainRuleRows(query.data) : [],
    busy: operation.busy,
    refreshing: query.isFetching,
    canRefresh: access.canUse,
    editor: allowed ? editor : undefined,
    error: failure,
    refresh,
    open: rule => {
      if (!operation.isCurrent() || !allowed || operation.busy || !query.data) return;
      operation.report();
      context.setEditing({
        scope: context.scope,
        value: {
          origin: rule?.origin ?? '',
          decision: rule?.decision ?? 'ALLOW',
          revision: query.data.revision,
          existing: Boolean(rule)
        }
      });
    },
    close: () => {
      if (operation.isCurrent() && !operation.busy) {
        context.setEditing(undefined);
        operation.report();
      }
    },
    save: async rule => {
      if (!operation.isCurrent() || !allowed || operation.busy || !editor || failure?.kind === 'conflict') return;
      const origin = canonicalDomainOrigin(rule.origin);
      if (!origin || (editor.existing && origin !== canonicalDomainOrigin(editor.origin))) {
        operation.report({ kind: 'invalid', code: 'BROWSER_DOMAIN_ORIGIN_INVALID' });
        return;
      }
      await operation.run(() => saveDomainRule({ ...rule, origin }, editor.revision), confirmed, context.reconcile);
    },
    remove: async origin => {
      if (!operation.isCurrent() || !allowed || !query.data || operation.busy) return;
      const revision = query.data.revision;
      await operation.run(() => deleteDomainRule(origin, revision), confirmed, context.reconcile);
    }
  };
}
