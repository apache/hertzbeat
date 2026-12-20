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

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { UploadOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Flex, Form, Input, Modal, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  DashboardImportFileError,
  readDashboardImportFile,
  validateDashboardImport,
  type DashboardImportIssue
} from '../model/signal-dashboard-import';
import styles from './signal-dashboard-import.module.css';

type ImportProps = {
  open: boolean;
  close: () => void;
  submit: (text: string, asCopy: boolean) => boolean;
};

export function SignalDashboardImport({ open, close, submit }: ImportProps) {
  const { t } = useTranslation();
  const [copy, setCopy] = useState(false);
  const input = useImportText(open);
  const dismiss = () => {
    input.edit('');
    setCopy(false);
    close();
  };
  return (
    <Modal
      open={open}
      destroyOnHidden
      width={640}
      title={t('signalDashboard.import')}
      cancelText={t('common.cancel')}
      okText={t('signalDashboard.importOpenDraft')}
      onCancel={dismiss}
      onOk={() => {
        if (!input.canSubmit) return;
        if (submit(input.text, copy)) dismiss();
        else input.rejectSubmit();
      }}
      okButtonProps={{ disabled: !input.canSubmit }}
    >
      <Typography.Paragraph type="secondary">{t('signalDashboard.importHelp')}</Typography.Paragraph>
      <ImportFields input={input} />
      <Checkbox checked={copy} onChange={event => setCopy(event.target.checked)}>
        {t('signalDashboard.importCopy')}
      </Checkbox>
    </Modal>
  );
}

function ImportFields({ input }: { input: ReturnType<typeof useImportText> }) {
  const { t } = useTranslation();
  const fieldId = useId();
  const hintId = fieldId + '-hint';
  const errorId = fieldId + '-error';
  return (
    <Form layout="vertical" component="div">
      <ImportFilePicker input={input} />
      <Form.Item
        label={t('signalDashboard.documentJson')}
        htmlFor={fieldId}
        extra={<span id={hintId}>{t('signalDashboard.importPasteHint')}</span>}
      >
        <Input.TextArea
          id={fieldId}
          aria-label={t('signalDashboard.documentJson')}
          aria-describedby={input.issue ? hintId + ' ' + errorId : hintId}
          aria-invalid={input.issue ? true : undefined}
          className={styles.document ?? ''}
          status={input.issue ? 'error' : ''}
          value={input.text}
          autoSize={{ minRows: 6, maxRows: 12 }}
          spellCheck={false}
          onChange={event => input.edit(event.target.value)}
        />
      </Form.Item>
      {input.issue && (
        <Alert
          className={styles.feedback ?? ''}
          id={errorId}
          showIcon
          type="error"
          message={t('signalDashboard.importValidation.' + input.issue.code, { path: input.issue.path })}
        />
      )}
    </Form>
  );
}

function ImportFilePicker({ input }: { input: ReturnType<typeof useImportText> }) {
  const { t } = useTranslation();
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <Form.Item label={t('signalDashboard.importFile')} extra={t('signalDashboard.importFileHint')}>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label={t('signalDashboard.importFile')}
        onChange={event => {
          void input.readFile(event.currentTarget.files?.[0]);
          event.currentTarget.value = '';
        }}
      />
      <Flex align="center" gap="small" wrap="wrap">
        <Button icon={<UploadOutlined aria-hidden="true" />} onClick={() => fileRef.current?.click()}>
          {t('signalDashboard.importChooseFile')}
        </Button>
        {input.fileName && (
          <Typography.Text className={styles.fileName ?? ''} code ellipsis={{ tooltip: input.fileName }}>
            {input.fileName}
          </Typography.Text>
        )}
        {input.reading && (
          <Typography.Text type="secondary" role="status">
            {t('signalDashboard.importReading')}
          </Typography.Text>
        )}
      </Flex>
    </Form.Item>
  );
}

function useImportText(open: boolean) {
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [reading, setReading] = useState(false);
  const [readIssue, setReadIssue] = useState<DashboardImportIssue>();
  const [rejected, setRejected] = useState(false);
  const generation = useRef(0);
  const retire = () => {
    generation.current += 1;
  };
  useEffect(() => {
    generation.current += 1;
    return () => {
      generation.current += 1;
    };
  }, [open]);
  const validation = useMemo(() => (text.trim() ? validateDashboardImport(text) : null), [text]);
  const issue = readIssue ?? validation ?? (rejected ? { code: 'submit' as const } : null);
  const edit = (value: string) => {
    retire();
    setFileName('');
    setReading(false);
    setText(value);
    setReadIssue(undefined);
    setRejected(false);
  };
  const readFile = async (file: File | undefined) => {
    if (!file) return;
    edit('');
    setFileName(file.name);
    setReading(true);
    const current = generation.current;
    try {
      const value = await readDashboardImportFile(file);
      if (generation.current !== current) return;
      setText(value);
      if (!value.trim()) setReadIssue({ code: 'syntax' });
    } catch (error) {
      if (generation.current === current)
        setReadIssue({ code: error instanceof DashboardImportFileError ? error.code : 'read' });
    } finally {
      if (generation.current === current) setReading(false);
    }
  };
  return {
    text,
    fileName,
    reading,
    issue,
    canSubmit: !!text.trim() && !reading && !issue,
    edit,
    readFile,
    rejectSubmit: () => setRejected(true)
  };
}
