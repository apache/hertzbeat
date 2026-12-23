/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import isEqual from 'lodash/isEqual';
import { useState, type ComponentProps } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { incidentDocumentPath } from '@/shared/navigation/incident-path';
import { MetricResult } from '../components/metric-result';
import { MetricIncidentForm } from '../components/metric-incident-form';
import { useDeclareIncident, useIncidentWorkspace, incidentFailure } from '../controller/use-metric-incidents';
import { captureIncidentMetricQuery } from '../model/incident-metric-query';
import { metricQueryCaption } from '../model/metric-query-caption';
import { measuredGraph, type IncidentSignal } from '../model/metric-incident';
import { formatShortLocalTimeRange } from '@/shared/time/format-local-time';

type Props = ComponentProps<typeof MetricResult> & { canDeclare: boolean };
type Draft = { workspace: string; key: string; caption: string; signal: IncidentSignal };
// Web Crypto also provides random bytes on private HTTP development origins.
function newIncidentKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function incidentGraph({ data, query, timeWindow, graphTitle }: ComponentProps<typeof MetricResult>) {
  if (!timeWindow || !data?.incidentReads?.length) return undefined;
  const caption = graphTitle?.trim() || metricQueryCaption(query, data.composition?.plan, data.query);
  const fixed = captureIncidentMetricQuery(query, timeWindow);
  if (!caption.trim() || !fixed || !measuredGraph(data, fixed)) return undefined;
  return { caption, signal: { query: fixed, quickTitle: graphTitle ?? null, reads: data.incidentReads } };
}

export function DeclaringMetricResult({ canDeclare, ...props }: Props) {
  const workspace = useIncidentWorkspace();
  const [draft, setDraft] = useState<Draft>();
  const graph = canDeclare && workspace ? incidentGraph(props) : undefined;
  const open = workspace && graph ? () => setDraft({ ...graph, workspace, key: newIncidentKey() }) : undefined;
  const current =
    draft &&
    graph &&
    draft.workspace === workspace &&
    draft.signal.reads === graph.signal.reads &&
    isEqual(draft.signal.query, graph.signal.query);
  return (
    <>
      <MetricResult {...props} openIncident={open} alertReturnPath={workspace ? props.alertReturnPath : undefined} />
      {current && (
        <IncidentDialog key={draft.key} draft={draft} close={() => setDraft(undefined)} leave={props.onLeaveGraph} />
      )}
    </>
  );
}
function IncidentDialog({ draft, close, leave }: { draft: Draft; close: () => void; leave: (() => void) | undefined }) {
  const { i18n } = useTranslation();
  const save = useDeclareIncident(draft.workspace);
  const navigate = useNavigate();
  const { start, end, timeZone } = draft.signal.query;
  const range =
    formatShortLocalTimeRange(start, end, { date: true, locale: i18n.language, timeZone }) + ' · ' + timeZone;
  return (
    <MetricIncidentForm
      caption={draft.caption}
      range={range}
      pending={save.isPending}
      error={save.isError ? incidentFailure(save.error) : undefined}
      onCancel={() => {
        if (!save.isPending) close();
      }}
      onConfirm={(title, severity) =>
        save.mutate(
          { key: draft.key, signal: draft.signal, title, severity },
          {
            onSuccess: key => {
              close();
              leave?.();
              void navigate(incidentDocumentPath(key));
            }
          }
        )
      }
    />
  );
}
