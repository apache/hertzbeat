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

import { Alert, App, Button, Space, Typography } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { saveBrowserDownload } from '@/shared/browser-download';

import { exampleNotice, materializeBlock } from '../model/instrumentation-instructions';
import type { launchAdvice } from '../model/instrumentation-launch';
import type { GuideBlock } from '../model/instrumentation-v2-contract';
import { StepNote } from './instrumentation-guide-note';
import { translateBackend } from './instrumentation-i18n';
import styles from './instrumentation-guide-code.module.css';
import steps from './instrumentation-instructions.module.css';

type StepProps = {
  block: GuideBlock;
  position: number;
  directJar?: boolean;
  launch?: ReturnType<typeof launchAdvice>;
  file: string | undefined;
  token: string;
  onCopy: (block: GuideBlock) => Promise<void>;
};

export function GuideReference({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

const referenceTitles: Record<string, string> = {
  start_sdk_initialization: 'instrumentation.instructions.goFile',
  start_application_startup: 'instrumentation.instructions.goMain',
  sdk_setup: 'instrumentation.launch.dependencies',
  sdk_example: 'instrumentation.launch.initialization'
};

export function InstructionBlock(props: StepProps) {
  const { t } = useTranslation();
  const { block } = props;
  const reference = props.launch?.project && referenceTitles[block.id];
  const title = reference
    ? t(reference)
    : props.directJar
      ? t('instrumentation.instructions.direct')
      : t(`instrumentation.instructions.title.${block.id}`, {
          defaultValue: translateBackend(t, block.titleKey)
        });
  if (block.content) return <CodeStep {...props} title={title} />;
  const description = block.bodyKey ? translateBackend(t, block.bodyKey) : undefined;
  if (block.href) return <GuideReference href={block.href}>{title}</GuideReference>;
  return (
    <Alert showIcon type={block.type === 'warning' ? 'warning' : 'info'} message={title} description={description} />
  );
}

function CodeStep({ block, token, file, position, title, onCopy, launch }: StepProps & { title: string }) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const id = useId();
  const notice = exampleNotice(block);
  const [showNotice, setShowNotice] = useState(false);
  const protectedBlock = block.placeholders.includes('authorizationToken');
  const missing = protectedBlock && !token.trim();
  return (
    <article className={styles.block} data-guide-block={block.id} aria-labelledby={id}>
      <header className={styles.blockHeader}>
        <div>
          <Typography.Text strong id={id}>
            {position > 0 && <span className={steps.number}>{position}. </span>}
            {title}
          </Typography.Text>
          <Typography.Text type="secondary">
            {translateBackend(t, block.executionLocationKey)} · {block.language}
          </Typography.Text>
          {file && <FileDestination file={file} append={block.id === 'install_php_extension'} />}
        </div>
        <Space size="small" wrap>
          {notice && (
            <Button
              size="small"
              aria-expanded={showNotice}
              aria-controls={id + '-notice'}
              onClick={() => setShowNotice(!showNotice)}
            >
              {t('instrumentation.instructions.licenseHeader')}
            </Button>
          )}
          {file && <DownloadFile block={block} file={file} token={token} />}
          {protectedBlock && !missing && (
            <Button size="small" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>
              {t(revealed ? 'instrumentation.instructions.hide' : 'instrumentation.instructions.show')}
            </Button>
          )}
          <CopyCommand block={block} onCopy={onCopy} missing={missing} />
        </Space>
      </header>
      <StepNote block={block} launch={launch} />
      <CodePreview launch={launch} file={file}>
        <pre tabIndex={0} role="group" aria-label={title} data-release-private={protectedBlock || undefined}>
          <code>
            {notice && (
              <span id={id + '-notice'} hidden={!showNotice}>
                {notice}
              </span>
            )}
            {displayed(block, token, revealed).slice(notice.length)}
          </code>
        </pre>
      </CodePreview>
      {block.href && <GuideReference href={block.href}>{t('instrumentation.v2.openOfficialLink')}</GuideReference>}
    </article>
  );
}

function CodePreview({ launch, file, children }: Pick<StepProps, 'launch' | 'file'> & { children: React.ReactNode }) {
  const { t } = useTranslation();
  if (!file || !launch?.project) return children;
  return (
    <details className={steps.preview} data-code-preview>
      <summary>{t('instrumentation.instructions.viewSource')}</summary>
      {children}
    </details>
  );
}

function CopyCommand({ block, onCopy, missing }: Pick<StepProps, 'block' | 'onCopy'> & { missing: boolean }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await onCopy(block);
      setCopied(true);
      void message.success({ key: 'instrumentation-copy', content: t('instrumentation.copySuccess') });
    } catch {
      setCopied(false);
      void message.warning(t('instrumentation.copyFailed'));
    }
  };
  return (
    <Button size="small" data-copy disabled={missing} onClick={() => void copy()}>
      {t(copyLabel(missing, copied))}
    </Button>
  );
}

function FileDestination({ file, append }: { file: string; append: boolean }) {
  const { t } = useTranslation();
  return (
    <Typography.Text>
      {t(append ? 'instrumentation.instructions.append' : 'instrumentation.instructions.save')}{' '}
      <code data-save-as>{file}</code>
      {!append && file.includes('/') && <> · {t('instrumentation.instructions.subdirectory')}</>}
    </Typography.Text>
  );
}

function DownloadFile({ block, file, token }: { block: GuideBlock; file: string; token: string }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  const content = block.content;
  const filename = file.split('/').at(-1);
  const secret = token.trim();
  if (!filename || !/^(?:[\w][\w.-]*\/)*[\w][\w.-]*$/.test(file)) return null;
  if (block.type !== 'code' || !content || block.id === 'install_php_extension') return null;
  if (block.placeholders.length || content.includes('${HERTZBEAT_TOKEN}')) return null;
  if (secret && (content.includes(secret) || file.includes(secret))) return null;
  const download = () => {
    try {
      saveBrowserDownload({ data: new Blob([content], { type: 'text/plain;charset=utf-8' }), filename });
    } catch {
      void message.warning(t('instrumentation.instructions.downloadFailed'));
    }
  };
  return (
    <Button size="small" data-download onClick={download}>
      {t('instrumentation.instructions.download')}
    </Button>
  );
}

function copyLabel(missing: boolean, copied: boolean) {
  if (missing) return 'instrumentation.tokenRequired';
  return copied ? 'instrumentation.instructions.copied' : 'instrumentation.action.copy';
}

function displayed(block: GuideBlock, token: string, revealed: boolean) {
  const content = block.content ?? '';
  if (!revealed) return content.replaceAll('${HERTZBEAT_TOKEN}', '••••••••');
  try {
    return materializeBlock(content, block.placeholders, token);
  } catch {
    return content;
  }
}
