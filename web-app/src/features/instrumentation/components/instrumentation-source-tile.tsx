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

import { Tooltip, Typography } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SIGNALS, type SourceEntry } from '../model/instrumentation-v2-contract';
import { forwardingCollector } from '../model/instrumentation-setup';
import { sourceRoute, translateBackend } from './instrumentation-i18n';
import { InstrumentationSourceIcon } from './instrumentation-source-icon';
import styles from './instrumentation-shell.module.css';
import directoryStyles from './instrumentation-source-directory.module.css';

const sourceDetails: Record<string, string> = {
  quick_start: 'telemetrygen',
  java: 'Spring Boot · JAR',
  dotnet: 'ASP.NET Core',
  nodejs: 'Node.js · Express',
  python: 'Django · Flask',
  php: 'PHP · Laravel',
  go: 'SDK',
  other_languages: 'OTEL_*',
  cpp: 'C++17',
  ruby: 'SDK',
  rust: 'SDK',
  elixir: 'OTP',
  swift: 'SDK',
  hertzbeat_hybrid_collector: 'OTLP/HTTP · gRPC',
  opentelemetry_collector: 'OTLP/HTTP · gRPC',
  hertzbeat_file_logs: '/var/log/…/*.log',
  hertzbeat_host_metrics: 'CPU · RAM · I/O',
  hertzbeat_prometheus: 'HTTP · /metrics',
  fluent_bit: 'Fluent Forward',
  fluentd: 'Fluent Forward',
  logstash: 'TCP',
  vector: 'OTLP/HTTP',
  syslog: 'RFC 5424 · TCP',
  nginx: '/var/log/nginx/access.log'
};

function SourceStatus({ source }: { source: SourceEntry }) {
  const { t } = useTranslation();
  if (source.support !== 'supported')
    return (
      <span className={styles.sourceStatus} data-support={source.support}>
        {t(`instrumentation.capability.${source.support}`)}
      </span>
    );
  const partial = SIGNALS.filter(signal => source.signals[signal] === 'preview').map(signal => ({
    key: String(signal),
    label: t(`instrumentation.signal.${signal}`)
  }));
  if (source.recipeIds.includes('go_ebpf_preview')) partial.push({ key: 'ebpf', label: 'eBPF' });
  return partial.map(scope => (
    <span key={scope.key} className={styles.sourceStatus} data-preview-scope={scope.key}>
      {scope.label} · {t('instrumentation.capability.preview')}
    </span>
  ));
}

export function InstrumentationSourceTile(props: { source: SourceEntry; onSelect: (sourceId: string) => void }) {
  const { t } = useTranslation();
  const source = props.source;

  const description = useId();
  const collector = forwardingCollector(source.id);
  const hybrid = collector === 'hertzbeat_hybrid_collector';
  const name = hybrid ? t(`instrumentation.v2.directory.task.${source.id}`) : translateBackend(t, source.labelKey);
  const path = sourceRoute(t, source.id);
  const via = collector ? 'Contrib' : t('instrumentation.v2.directory.direct');
  const enabled = SIGNALS.filter(signal => source.signals[signal] !== 'unsupported');
  const signalText = enabled.map(signal => t(`instrumentation.signal.${signal}`)).join(' · ');
  const detail = translateBackend(t, source.descriptionKey);
  const statuses = <SignalDetails source={source} />;
  return (
    <Tooltip
      trigger={['hover', 'focus']}
      classNames={{ root: directoryStyles.sourceHint! }}
      mouseEnterDelay={0.25}
      title={
        <div className={directoryStyles.routeHint}>
          <strong>{path}</strong>
          <span>{detail}</span>
          <span className={directoryStyles.routeSignals}>{statuses}</span>
        </div>
      }
    >
      <span className={directoryStyles.sourceAction}>
        <button
          type="button"
          className={styles.sourceTile}
          disabled={source.support === 'unsupported'}
          aria-label={name}
          aria-describedby={description}
          data-source-id={source.id}
          onClick={() => props.onSelect(source.id)}
        >
          <InstrumentationSourceIcon source={source} />
          <span className={styles.sourceInfo}>
            <span className={styles.sourceName}>
              {name}
              <SourceStatus source={source} />
            </span>
            <span className={styles.sourceDetail}>{sourceDetails[source.id]}</span>
            <span className={styles.sourceDetail}>
              {!hybrid && <>{via} · </>}
              {signalText}
            </span>
          </span>
          <span id={description} className={styles.sourceAssistiveText}>
            {path}. {detail} {statuses}
          </span>
        </button>
      </span>
    </Tooltip>
  );
}

export function HybridTasks({ sources, onSource }: { sources: SourceEntry[]; onSource: (id: string) => void }) {
  const { t } = useTranslation();
  if (!sources.length) return null;
  return (
    <section
      className={directoryStyles.hybrid}
      aria-label={t('instrumentation.v2.directory.source.hertzbeat_hybrid_collector')}
    >
      <div className={directoryStyles.hybridHeader}>
        <Typography.Title level={3}>
          {t('instrumentation.v2.directory.source.hertzbeat_hybrid_collector')}
        </Typography.Title>
        <Typography.Text type="secondary">{t('instrumentation.v2.directory.hybridTasks')}</Typography.Text>
      </div>
      <div className={directoryStyles.tasks}>
        {sources.map(source => (
          <InstrumentationSourceTile key={source.id} source={source} onSelect={onSource} />
        ))}
      </div>
    </section>
  );
}

function SignalDetails({ source }: { source: SourceEntry }) {
  const { t } = useTranslation();
  return SIGNALS.filter(signal => source.signals[signal] !== 'unsupported').map(signal => (
    <span key={signal}>
      {t(`instrumentation.signal.${signal}`)}
      {source.signals[signal] === 'preview' && ' · ' + t('instrumentation.capability.preview')}
    </span>
  ));
}
