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

import { serviceMapHistoryMs } from '@/shared/navigation/service-map-history';
import { useTranslation } from 'react-i18next';
import { useEmbeddedServiceMap } from '../controller/use-embedded-service-map';
import { MapContent, type EmbeddedMapProps } from '../components/embedded-service-map';

export function EmbeddedServiceMap(props: EmbeddedMapProps) {
  const { t } = useTranslation();
  if (props.window.to - props.window.from > serviceMapHistoryMs)
    return <p role="alert">{t('exploreMetric.panelWindowDays', { count: serviceMapHistoryMs / 86_400_000 })}</p>;
  return <BoundedServiceMap {...props} />;
}

function BoundedServiceMap(props: EmbeddedMapProps) {
  const { t } = useTranslation();
  const result = useEmbeddedServiceMap(props.scope, props.window, props.revision);
  if (result.failure && !result.graph) return <p role="alert">{t('topology.evidence.' + result.failure)}</p>;
  if (!result.graph) return <p role="status">{t('topology.evidence.loading')}</p>;
  if (!result.graph.graph.nodes.length && !result.graph.summary.partial)
    return <p role="status">{t('topology.evidence.emptyCalls')}</p>;
  return (
    <MapContent
      key={JSON.stringify(props.scope)}
      {...props}
      presentation={result.graph}
      loading={result.loading}
      moreRelations={result.moreRelations}
      failure={result.failure}
      refresh={() => void result.refresh()}
    />
  );
}
