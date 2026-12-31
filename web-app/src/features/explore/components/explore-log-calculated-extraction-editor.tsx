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
import { Button, Input, Modal, Select } from 'antd';
import type { TFunction } from 'i18next';
import { sampleSelection } from '../model/extraction-suggestion';
import type { LogFacetField } from '../model/explore-log-facets';
import type { ExtractionEditorParams } from './calculated-extraction-editor-contract';
import { useExtractionEditor } from './use-calculated-extraction-editor';
import styles from './explore-log-transaction-editor.module.css';

type Preview = { definitionId: string; values: Record<string, string | number | boolean | null> };
type Props = ExtractionEditorParams & {
  t: TFunction;
  sources: LogFacetField[];
  modeControl: ReactNode;
};

export function ExploreLogCalculatedExtractionEditor(props: Props) {
  const editor = useExtractionEditor(props);
  return (
    <Modal
      title={props.t('explore.logCalculated.mode')}
      open
      onCancel={editor.cancel}
      footer={<ExtractionActions {...{ editor, t: props.t }} />}
    >
      <div className={styles.calculatedEditor}>
        {props.modeControl}
        <ExtractionInputs {...{ editor, t: props.t, sources: props.sources }} />
        {editor.error && (
          <p role="alert">
            {editor.errorPath && (
              <strong>{props.t(`explore.logCalculatedV2.validationPaths.${editor.errorPath}`)}: </strong>
            )}
            {props.t(`explore.logCalculatedV2.${editor.error}`)}
          </p>
        )}
        {editor.preview && <ExtractionPreview preview={editor.preview} t={props.t} />}
      </div>
    </Modal>
  );
}

type EditorProps = { editor: ReturnType<typeof useExtractionEditor>; t: TFunction };

function ExtractionInputs({ editor, t, sources }: EditorProps & Pick<Props, 'sources'>) {
  const sourceOptions = extractionSourceOptions(sources, t);
  return (
    <>
      <label>
        {t('explore.logCalculatedV2.source')}
        <Select
          aria-label={t('explore.logCalculatedV2.source')}
          showSearch
          optionFilterProp="label"
          value={editor.source}
          onChange={editor.setSource}
          options={sourceOptions}
        />
      </label>
      <ExtractionSample editor={editor} t={t} />
      <ExtractionPattern editor={editor} t={t} />
      <small>
        {t(editor.engine === 'regex' ? 'explore.logCalculatedV2.regexHint' : 'explore.logCalculatedV2.grokMacros')}
      </small>
      {editor.capturePatternMissing && <small role="status">{t('explore.logCalculatedV2.namedCaptureRequired')}</small>}
      <Button
        disabled={!editor.canGenerate}
        onMouseDown={event => {
          if (editor.activeSelection) event.preventDefault();
        }}
        onClick={editor.generate}
      >
        {t(editor.activeSelection ? 'explore.logCalculatedV2.extractSelection' : 'explore.logCalculatedV2.generate')}
      </Button>
      {editor.multilineGrok && <small role="status">{t('explore.logCalculatedV2.grokMultilineUnsupported')}</small>}
    </>
  );
}

function ExtractionSample({ editor, t }: EditorProps) {
  return (
    <>
      <label>
        {t('explore.logCalculatedV2.sample')}
        <Input.TextArea
          aria-label={t('explore.logCalculatedV2.sample')}
          value={editor.sample}
          onChange={event => editor.setSample(event.target.value)}
          onSelect={event => {
            const { selectionStart: start, selectionEnd: end } = event.currentTarget;
            editor.select(end > start ? sampleSelection(editor.sample, start, end) : undefined);
          }}
          rows={2}
        />
      </label>
      <small>{t('explore.logCalculatedV2.selectionHint')}</small>
      <small>{t('explore.logCalculatedV2.sampleOnly')}</small>
      {editor.selectionFailed && <small role="alert">{t('explore.logCalculatedV2.selectionUnavailable')}</small>}
    </>
  );
}

function extractionSourceOptions(sources: LogFacetField[], t: TFunction) {
  return [
    { value: 'builtin:body', label: t('explore.logCalculatedV2.messageBody') },
    ...sources
      .filter(field => field.id !== 'builtin:body')
      .map(field => ({
        value: field.id,
        label:
          field.source === 'builtin'
            ? t(`explore.logFacets.builtin.${field.key}`)
            : t(
                field.source === 'resource'
                  ? 'explore.logCalculatedV2.resourceSource'
                  : 'explore.logCalculatedV2.attributeSource',
                {
                  name: field.key
                }
              )
      }))
  ];
}

function ExtractionActions({ editor, t }: EditorProps) {
  return (
    <div className={styles.calculatedActions}>
      <Button onClick={editor.cancel}>{t('common.cancel')}</Button>
      <Button
        aria-label={t('explore.logCalculatedV2.preview')}
        aria-busy={editor.pending}
        loading={editor.pending}
        disabled={!editor.candidate}
        onClick={() => void editor.run(true)}
      >
        {t('explore.logCalculatedV2.preview')}
      </Button>
      <Button
        type="primary"
        aria-label={t('common.confirm')}
        aria-busy={editor.pending}
        loading={editor.pending}
        disabled={!editor.candidate}
        onClick={() => void editor.run(false)}
      >
        {t('common.confirm')}
      </Button>
    </div>
  );
}

function ExtractionPreview({ preview, t }: { preview: Preview; t: TFunction }) {
  return (
    <div aria-label={t('explore.logCalculatedV2.preview')}>
      <strong>{t('explore.logCalculatedV2.preview')}</strong>
      <dl className={styles.extractionPreview}>
        {Object.entries(preview.values).map(([name, value]) => (
          <div key={name}>
            <dt>#{name}</dt>
            <dd>
              {previewValue(value, t)}
              <small>{t(`explore.logCalculatedV2.previewTypes.${value === null ? 'null' : typeof value}`)}</small>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function previewValue(value: string | number | boolean | null, t: TFunction) {
  if (value === null) return t('explore.logCalculatedV2.noValue');
  if (value === '') return t('explore.logCalculatedV2.emptyValue');
  return typeof value === 'string' ? JSON.stringify(value) : String(value);
}

function ExtractionPattern({ editor, t }: EditorProps) {
  return (
    <div className={styles.extractionPatternRow}>
      <label>
        {t('explore.logCalculatedV2.pattern')}
        <Input.TextArea
          aria-label={t('explore.logCalculatedV2.pattern')}
          value={editor.pattern}
          onChange={event => editor.setPattern(event.target.value)}
          placeholder={editor.engine === 'regex' ? '^(?<token>[A-Za-z]+)$' : '^%{notSpace:token}$'}
          rows={3}
        />
      </label>
      <label>
        {t('explore.logCalculatedV2.engine')}
        <Select
          aria-label={t('explore.logCalculatedV2.engine')}
          value={editor.engine}
          onChange={editor.setEngine}
          options={[
            { value: 'grok', label: 'Grok' },
            { value: 'regex', label: 'Regex' }
          ]}
        />
      </label>
    </div>
  );
}
