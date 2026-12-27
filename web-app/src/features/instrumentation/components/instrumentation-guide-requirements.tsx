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

import { App, Button, Descriptions, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { appMetadata } from '@/core/app-metadata';
import { copyBrowserText } from '@/shared/browser-clipboard';
import type { IntakeTransport, RenderResponse, ServiceIdentity } from '../model/instrumentation-v2-contract';
import { launchAdvice } from '../model/instrumentation-launch';
import { collectorChecks, type SetupDraft } from '../model/instrumentation-setup';
import { instructionKey } from '../model/instrumentation-instructions';
import { GuideReference } from './instrumentation-guide-step';
import styles from './instrumentation-guide.module.css';
import steps from './instrumentation-instructions.module.css';

type RequirementProps = {
  guide: RenderResponse;
  token: string;
  hostPlatform?: string | undefined;
  parameters?: SetupDraft | undefined;
  transport?: IntakeTransport | undefined;
  environment?: string | undefined;
};

const appRuntimes = new Map([
  ['java', 'java'],
  ['spring', 'java'],
  ['node', 'node'],
  ['express', 'node'],
  ['php', 'php'],
  ['laravel', 'php'],
  ['django', 'python'],
  ['flask', 'python'],
  ['dotnet', 'dotnet']
]);

function hostPreparation(key: string, example: boolean, managed: boolean) {
  const runtime = appRuntimes.get(key);
  if (runtime && !example && (runtime !== 'python' || managed))
    return 'own' + runtime.charAt(0).toUpperCase() + runtime.slice(1);
  if (!managed || key === 'generic' || key === 'hybrid') return 'prepare.' + key;
}

function DockerImageRequirements({ source }: { source: string }) {
  const { t } = useTranslation();
  const runtime = appRuntimes.get(source);
  return (
    <>
      {source === 'go' && <Typography.Text>{t('instrumentation.instructions.goImage')}</Typography.Text>}
      {source === 'django' && <Typography.Text>{t('instrumentation.launch.djangoImage')}</Typography.Text>}
      {runtime && <Typography.Text>{t(`instrumentation.launch.${runtime}Image`)}</Typography.Text>}
    </>
  );
}

function ImageRequirements({
  source,
  cluster,
  intro
}: {
  source: string;
  cluster: boolean;
  intro?: string | undefined;
}) {
  const { t } = useTranslation();
  const runtime = appRuntimes.get(source);
  const workload = source === 'django' || source === 'laravel' ? source : (runtime ?? source);
  if (source === 'ebpf')
    return (
      <>
        <Typography.Text>{t('instrumentation.instructions.prepare.ebpf')}</Typography.Text>
        <Typography.Text>
          {t(cluster ? 'instrumentation.instructions.ebpfPod' : 'instrumentation.instructions.ebpfContainer')}
        </Typography.Text>
      </>
    );
  return (
    <>
      {cluster && workload !== 'generic' && (
        <Typography.Text data-workload={workload}>{t(`instrumentation.instructions.${workload}Pod`)}</Typography.Text>
      )}
      <Typography.Text>{t(`instrumentation.instructions.${cluster ? 'pod' : 'image'}`)}</Typography.Text>
      {intro && <Typography.Text>{t(`instrumentation.launch.${intro}`)}</Typography.Text>}
      {!cluster && <DockerImageRequirements source={source} />}
      {source === 'generic' && <Typography.Text>{t('instrumentation.instructions.prepare.generic')}</Typography.Text>}
    </>
  );
}

function PreparationNote(props: RequirementProps) {
  const { t } = useTranslation();
  const { environment = 'vm', parameters = {} } = props;
  const key = instructionKey(props.guide);
  const launch = launchAdvice(props.guide.recipeId, key, parameters, environment);
  if (environment === 'docker' || environment === 'kubernetes')
    return <ImageRequirements source={key} cluster={environment === 'kubernetes'} intro={launch?.intro} />;
  const title = hostPreparation(key, Boolean(parameters.example), Boolean(launch));
  return (
    <>
      {launch && key === 'swiftRelay' && <Typography.Text>{t('instrumentation.launch.swiftRelay')}</Typography.Text>}
      {title && <Typography.Text>{t(`instrumentation.instructions.${title}`)}</Typography.Text>}
      {title === 'ownPhp' && !launch && <Typography.Text>{t('instrumentation.instructions.phpCli')}</Typography.Text>}
      {launch && (
        <Typography.Text>{t(`instrumentation.launch.${launch.intro}`, { target: launch.target })}</Typography.Text>
      )}
    </>
  );
}

export function GuideRequirements(props: RequirementProps) {
  const { t } = useTranslation();
  const preflight = collectorChecks(props.guide.recipeId, props.parameters);
  const merging = props.parameters?.launch === 'merge';
  return (
    <div className={steps.intro} data-guide-preparation>
      {preflight && !merging && <CollectorPackage platform={props.hostPlatform} />}
      {preflight && merging && (
        <Typography.Text strong>{t('instrumentation.instructions.mergeCollector')}</Typography.Text>
      )}
      <PreparationNote {...props} />
      {props.transport === 'grpc' && props.guide.recipeId.startsWith('php_') && (
        <Typography.Text type="warning">{t('instrumentation.launch.phpGrpc')}</Typography.Text>
      )}
      {props.guide.recipeId === 'python_django_zero_code' && (
        <Typography.Text>{t('instrumentation.launch.django')}</Typography.Text>
      )}
      {preflight && <CollectorPreflight checks={preflight} mergeService={merging ? props.guide.service : undefined} />}
      {props.token && <Typography.Text type="secondary">{t('instrumentation.instructions.secret')}</Typography.Text>}
      <GuideVersions guide={props.guide} />
    </div>
  );
}

function CollectorPreflight({ checks, mergeService }: { checks: string; mergeService: ServiceIdentity | undefined }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await copyBrowserText(checks);
      setCopied(true);
    } catch {
      setCopied(false);
      void message.warning(t('instrumentation.copyFailed'));
    }
  }
  return (
    <div className={steps.preflight} data-preflight>
      <div className={steps.checkHeader}>
        <Typography.Text strong>{t('instrumentation.instructions.beforeCollector')}</Typography.Text>
        <Button size="small" onClick={() => void copy()}>
          {t(copied ? 'instrumentation.instructions.copied' : 'instrumentation.instructions.copyCheck')}
        </Button>
      </div>
      {mergeService && (!mergeService.namespace || !mergeService.environment) && (
        <Typography.Text type="warning">{t('instrumentation.instructions.mergeScope')}</Typography.Text>
      )}
      <Typography.Text>{t('instrumentation.instructions.collectorKeys')}</Typography.Text>
      <pre>
        <code>{checks}</code>
      </pre>
      <Typography.Text type="secondary">{t('instrumentation.instructions.checkCollector')}</Typography.Text>
    </div>
  );
}

function CollectorPackage({ platform }: { platform: string | undefined }) {
  const { t } = useTranslation();
  if (platform !== 'linux_arm64' && platform !== 'linux_amd64') return null;
  const archive = `apache-hertzbeat-collector-${appMetadata.version}-bin-${platform}.tar.gz`;
  return (
    <Typography.Text>
      <code data-collector-package>{archive}</code> {t('instrumentation.instructions.package')}{' '}
      <GuideReference href={appMetadata.documentation + 'download/'}>
        {t('instrumentation.instructions.distributions')}
      </GuideReference>
    </Typography.Text>
  );
}

function GuideVersions({ guide }: { guide: RenderResponse }) {
  const { t } = useTranslation();
  if (!guide.components.length) return null;
  return (
    <details className={steps.optional} data-optional="versions">
      <summary>{t('instrumentation.instructions.versions')}</summary>
      {guide.components.map(component => (
        <Descriptions
          key={component.name}
          size="small"
          column={{ xs: 1, sm: 2, md: 2, lg: 2, xl: 2, xxl: 2 }}
          className={styles.component!}
        >
          <Descriptions.Item label={t('instrumentation.v2.component')}>
            <GuideReference href={component.sourceUrl}>{component.name}</GuideReference>
          </Descriptions.Item>
          <Descriptions.Item label={t('instrumentation.v2.version')}>
            {component.version ?? t('instrumentation.v2.versionNotApplicable')}
          </Descriptions.Item>
          <Descriptions.Item label={t('instrumentation.v2.license')}>{component.license}</Descriptions.Item>
          <Descriptions.Item label={t('instrumentation.v2.origin')}>
            {component.official ? t('instrumentation.official') : t('instrumentation.v2.community')}
          </Descriptions.Item>
        </Descriptions>
      ))}
    </details>
  );
}
