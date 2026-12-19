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

import { App, Button, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { copyBrowserText } from '@/shared/browser-clipboard';
import { fileLogCheckpoint } from '../model/collector-preflight';
import { instructionKey } from '../model/instrumentation-instructions';
import { launchAdvice } from '../model/instrumentation-launch';
import { isDemoRun, setupValue, type SetupDraft } from '../model/instrumentation-setup';
import { pendingSignals } from '../model/instrumentation-troubleshooting';
import type { DetectionResponse, RenderResponse } from '../model/instrumentation-v2-contract';
import steps from './instrumentation-instructions.module.css';

type TrafficProps = {
  guide: RenderResponse;
  parameters?: SetupDraft | undefined;
  environment?: string | undefined;
  sample: boolean;
  applicationLog: boolean;
  onCheck?: (() => void) | undefined;
  onBegin?: (() => void) | undefined;
  locked?: boolean | undefined;
  active?: boolean;
  failed?: boolean;
  response?: DetectionResponse | undefined;
};

function trafficStatus({ active, failed, response }: TrafficProps) {
  if (failed) return 'failed';
  if (active) return 'active';
  if (response?.polling.decision === 'complete') return 'complete';
  return response ? 'repeat' : 'start';
}

const ownApplication = new Map([
  ['java', 'java'],
  ['spring', 'java'],
  ['node', 'node'],
  ['express', 'node'],
  ['dotnet', 'dotnet'],
  ['php', 'php'],
  ['laravel', 'laravel']
]);

function customEmission(mode: string, key: string) {
  if (mode === 'merge') return !['file', 'host', 'hybrid', 'scrape', 'nginx'].includes(key);
  return mode === 'queue' || ['go', 'ruby', 'rust', 'elixir', 'swift', 'swiftRelay', 'cpp'].includes(key);
}

function projectEmission(source: string) {
  if (source === 'go' || source === 'cpp') return source;
  return source === 'elixir' ? 'stockTrace' : 'stock';
}

function LaunchAction({ mode, source, service }: { mode: string; source: string; service: string }) {
  const { t } = useTranslation();
  const emitter = source === 'collector' || source === 'syslog' ? source : 'log';
  const container = source === 'go' && ['docker', 'compose'].includes(mode);
  const action = mode === 'merge' ? emitter : mode === 'queue' ? 'queue' : 'project';
  const hint = mode === 'integrate' ? projectEmission(source) : container ? 'goContainer' : action;
  return (
    <span data-first-action={mode === 'merge' ? 'merge' : action}>
      {t(`instrumentation.launch.emit.${hint}`, { service })}
    </span>
  );
}

function FirstAction({ guide, parameters, sample, applicationLog, environment }: TrafficProps) {
  const { t } = useTranslation();
  const key = instructionKey(guide);
  const own = !sample && ownApplication.get(key);
  const interval = Number(setupValue(guide.recipeId, 'intervalSeconds', parameters));
  const periodic = ['host', 'scrape'].includes(key);
  const launch = launchAdvice(guide.recipeId, key, parameters, environment);
  if (launch && ['django', 'flask'].includes(key))
    return <span data-first-action="web">{t('instrumentation.launch.emit.web')}</span>;
  if (launch && customEmission(launch.mode, key))
    return <LaunchAction mode={launch.mode} source={key} service={guide.service.name} />;
  if (applicationLog) return <span>{t('instrumentation.instructions.applicationLog')}</span>;
  return (
    <span data-first-action={own ? 'application' : sample ? 'example' : 'source'}>
      {t(own ? `instrumentation.instructions.own.${own}` : `instrumentation.instructions.emit.${key}`, {
        service: guide.service.name,
        interval
      })}
      {periodic && interval >= 120 && <strong> {t('instrumentation.instructions.longInterval')}</strong>}
    </span>
  );
}

function FileLogReadiness({ guide }: Pick<TrafficProps, 'guide'>) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [copied, setCopied] = useState(false);
  const command = fileLogCheckpoint(guide.service.name);
  const retry = guide.recipeId === 'nginx' ? 'nginxRetry' : 'logRetry';
  if (!command) return null;
  async function copy() {
    try {
      await copyBrowserText(command);
      setCopied(true);
    } catch {
      setCopied(false);
      void message.warning(t('instrumentation.copyFailed'));
    }
  }
  return (
    <div className={steps.preflight} data-log-readiness>
      <div className={steps.checkHeader}>
        <Typography.Text strong>{t('instrumentation.instructions.beforeLogCheck')}</Typography.Text>
        <Button size="small" onClick={() => void copy()}>
          {t(copied ? 'instrumentation.instructions.copied' : 'instrumentation.instructions.copyLogCheck')}
        </Button>
      </div>
      <span>{t('instrumentation.instructions.logCheckpoint')}</span>
      <pre>
        <code>{command}</code>
      </pre>
      <Typography.Text type="secondary">{t('instrumentation.instructions.logWatch')}</Typography.Text>
      <span>{t(`instrumentation.instructions.${retry}`)}</span>
    </div>
  );
}

function UpstreamScope({ guide }: Pick<TrafficProps, 'guide'>) {
  const { t } = useTranslation();
  if (guide.recipeId !== 'opentelemetry_collector') return null;
  const { service } = guide;
  const attributes = [
    ['service.name', service.name],
    ['service.namespace', service.namespace],
    ['deployment.environment.name', service.environment]
  ];
  if (service.serviceInstanceId) attributes.push(['service.instance.id', service.serviceInstanceId]);
  return (
    <div className={steps.intro} data-upstream-scope>
      <span>{t('instrumentation.instructions.upstreamScope')}</span>
      {attributes.map(([name, value]) => (
        <code key={name} data-upstream-attribute={name}>
          {name}={value || t('instrumentation.instructions.absentAttribute')}
        </code>
      ))}
    </div>
  );
}

function receivedSignal(response?: DetectionResponse) {
  return response && Object.values(response.signals).some(s => s.status === 'received');
}

function trafficMessage({ guide, environment, parameters }: TrafficProps, status: ReturnType<typeof trafficStatus>) {
  if (status !== 'complete' || !isDemoRun(guide.sourceKind, guide.recipeId, environment, parameters)) return status;
  return guide.recipeId === 'hertzbeat_prometheus' ? 'targetComplete' : 'demoComplete';
}

export function GenerateTraffic(props: TrafficProps) {
  const { t } = useTranslation();
  const status = trafficStatus(props);
  const waiting = pendingSignals(props.guide, props.response);
  const partial = status === 'active' && waiting.length > 0 && receivedSignal(props.response);
  const message = trafficMessage(props, status);
  return (
    <div className={steps.traffic} data-guide-traffic={status}>
      {status !== 'complete' && ['hertzbeat_file_logs', 'nginx'].includes(props.guide.recipeId) && (
        <FileLogReadiness key={props.guide.service.name} guide={props.guide} />
      )}
      <Typography.Text strong data-pending={partial ? waiting.join(',') : undefined}>
        {partial
          ? t('instrumentation.instructions.partial', {
              signals: waiting.map(s => t(`instrumentation.signal.${s}`)).join(' · ')
            })
          : t(`instrumentation.instructions.${message}`)}
      </Typography.Text>
      {(status === 'start' || (status === 'active' && !partial)) && <FirstAction {...props} />}
      {status === 'start' && props.locked && <span>{t('instrumentation.instructions.unlock')}</span>}
      <UpstreamScope guide={props.guide} />
      <TrafficActions {...props} />
    </div>
  );
}

function TrafficActions(props: TrafficProps) {
  const { t } = useTranslation();
  const status = trafficStatus(props);
  return (
    <div className={steps.actions}>
      {props.onBegin && status === 'start' && !props.locked && (
        <Button type="primary" onClick={props.onBegin}>
          {t('instrumentation.instructions.begin')}
        </Button>
      )}
      {props.onCheck && (
        <Button size="small" onClick={props.onCheck}>
          {t('instrumentation.instructions.view')}
        </Button>
      )}
    </div>
  );
}
