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

import { SearchOutlined } from '@ant-design/icons';
import { Button, Input, Typography } from 'antd';
import type { TFunction } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { forwardingCollector } from '../model/instrumentation-setup';
import type { CatalogResponse, SourceEntry } from '../model/instrumentation-v2-contract';
import { translateBackend } from './instrumentation-i18n';
import { InstrumentationSourceCategoryRail } from './instrumentation-source-category-rail';
import { HybridTasks, InstrumentationSourceTile } from './instrumentation-source-tile';
import styles from './instrumentation-shell.module.css';
import directoryStyles from './instrumentation-source-directory.module.css';

export type DirectoryFilter = { groupId?: string | undefined; query: string };
export type DirectoryProps = {
  filter?: DirectoryFilter;
  onFilter?: (next: DirectoryFilter) => void;
  catalog: CatalogResponse;
  agentlessTarget?: string;
  canCreateMonitor?: boolean;
  onSource: (sourceId: string) => void;
};

export function InstrumentationSourceDirectory(props: DirectoryProps) {
  const { t } = useTranslation();
  const [localFilter, setLocalFilter] = useState<DirectoryFilter>({ query: '' });
  const { groupId, query } = props.filter ?? localFilter;
  const change = props.onFilter ?? setLocalFilter;
  const available = useMemo(() => availableCatalog(props.catalog), [props.catalog]);
  const visible = filteredSources(available, groupId, query, t);
  const common =
    !groupId && !query.trim()
      ? commonSourceIds.flatMap(id => visible.filter(source => source.id === id && source.support === 'supported'))
      : [];
  const hybrid = visible.filter(isHybrid);
  const entries = visible.filter(source => !common.includes(source) && !isHybrid(source));
  return (
    <>
      <DirectorySearch query={query} onChange={value => change({ groupId, query: value })} />
      <InstrumentationSourceCategoryRail
        catalog={available}
        {...(groupId ? { groupId } : {})}
        onGroup={id => change({ query, groupId: id })}
      />
      <div className={styles.directory}>
        <div className={styles.sourceList}>
          <SourceGroup
            title={t('instrumentation.v2.directory.commonPaths')}
            groupId="common"
            sources={common}
            onSource={props.onSource}
          />
          <HybridTasks sources={hybrid} onSource={props.onSource} />
          {available.groups.map(group => (
            <SourceGroup
              key={group.id}
              groupId={group.id}
              title={translateBackend(t, group.labelKey)}
              sources={sourcesForGroup(entries, group.id, groupId)}
              onSource={props.onSource}
            />
          ))}
          {visible.length === 0 && (
            <div role="status" className={directoryStyles.noMatches}>
              <Typography.Text type="secondary">{t('instrumentation.v2.directory.noAvailableMatches')}</Typography.Text>
              <Button type="link" onClick={() => change({ query: '' })}>
                {t('instrumentation.v2.directory.clear')}
              </Button>
            </div>
          )}
        </div>
      </div>
      {props.agentlessTarget && (
        <AgentlessEntry target={props.agentlessTarget} create={Boolean(props.canCreateMonitor)} />
      )}
    </>
  );
}

function availableCatalog(catalog: CatalogResponse) {
  const sources = catalog.sources.filter(source => source.support !== 'unsupported' && source.recipeIds.length > 0);
  const groups = catalog.groups.filter(group => sources.some(source => source.groupIds.includes(group.id)));
  return { ...catalog, groups, sources };
}

function AgentlessEntry({ target, create }: { target: string; create: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={directoryStyles.agentlessEntry}>
      <Typography.Text type="secondary">{t('instrumentation.v2.directory.agentlessBoundary')}</Typography.Text>
      <Link data-hb-action to={target}>
        {t(create ? 'monitor.editor.newTitle' : 'dashboard.openMonitors')}
      </Link>
    </div>
  );
}

const commonSourceIds = ['quick_start', 'java', 'opentelemetry_collector'];

function isHybrid(source: SourceEntry) {
  return forwardingCollector(source.id) === 'hertzbeat_hybrid_collector';
}

const searchAliases: Record<string, string[]> = {
  quick_start: ['telemetrygen', 'demo'],
  java: ['spring boot', 'javaagent', 'jar'],
  dotnet: ['.net', 'asp.net core'],
  nodejs: ['node.js', 'express'],
  python: ['django', 'flask'],
  php: ['laravel'],
  go: ['golang', 'ebpf'],
  cpp: ['c++'],
  hertzbeat_file_logs: ['filelog', 'log file', 'file logs', '/var/log', '*.log', 'tail'],
  hertzbeat_hybrid_collector: ['otlp relay', '4317', '4318'],
  hertzbeat_prometheus: ['prometheus', 'scrape', '/metrics'],
  other_languages: ['otlp', 'otel sdk', 'opentelemetry sdk'],
  nginx: ['nginx', 'access.log'],
  hertzbeat_host_metrics: ['hostmetrics', 'cpu', 'memory'],
  opentelemetry_collector: ['otelcol', 'otelcol-contrib'],
  fluent_bit: ['fluent bit', 'fluent-bit'],
  syslog: ['rfc5424', 'logger', 'rsyslog', '15514']
};

function SourceGroup(props: {
  groupId: string;
  title: string;
  sources: SourceEntry[];
  onSource: (id: string) => void;
}) {
  if (props.sources.length === 0) return null;
  return (
    <section className={styles.sourceGroup} aria-label={props.title}>
      <Typography.Title level={3}>{props.title}</Typography.Title>
      <div className={styles.sourceGrid} data-source-group={props.groupId}>
        {props.sources.map(source => (
          <InstrumentationSourceTile key={source.id} source={source} onSelect={props.onSource} />
        ))}
      </div>
    </section>
  );
}

function filteredSources(catalog: CatalogResponse, groupId: string | undefined, query: string, t: TFunction) {
  const normalize = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[\s._-]+/gu, '');
  const needle = normalize(query);
  const entries = catalog.sources.filter(source => !groupId || source.groupIds.includes(groupId));
  if (!needle) return entries;
  const names = (source: SourceEntry) => {
    const collector = forwardingCollector(source.id);
    const aliases = isHybrid(source)
      ? ['hybrid', 'hertzbeat hybrid collector', t(`instrumentation.v2.directory.task.${source.id}`)]
      : collector === 'opentelemetry_collector'
        ? ['contrib']
        : [];
    return [source.id, translateBackend(t, source.labelKey), ...aliases, ...(searchAliases[source.id] ?? [])].map(
      normalize
    );
  };
  const exact = entries.filter(source => names(source).includes(needle));
  if (exact.length) return exact;
  return entries.filter(source =>
    [...names(source), normalize(translateBackend(t, source.descriptionKey))].some(value => value.includes(needle))
  );
}

function sourcesForGroup(sources: SourceEntry[], groupId: string, activeGroupId: string | undefined) {
  if (activeGroupId) return activeGroupId === groupId ? sources : [];
  return sources.filter(source => source.groupIds[0] === groupId);
}

function DirectorySearch({ query, onChange }: { query: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className={styles.sourceIntro}>
      <div>
        <Typography.Title level={2}>{t('instrumentation.v2.connectTitle')}</Typography.Title>
        <Typography.Text type="secondary">{t('instrumentation.v2.description')}</Typography.Text>
      </div>
      <Input
        type="search"
        prefix={<SearchOutlined aria-hidden />}
        className={styles.sourceSearch}
        value={query}
        allowClear
        onChange={event => onChange(event.target.value)}
        aria-label={t('instrumentation.v2.directory.search')}
        placeholder={t('instrumentation.v2.directory.search')}
      />
    </div>
  );
}
