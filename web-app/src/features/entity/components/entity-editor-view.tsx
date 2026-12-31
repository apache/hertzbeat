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

import { Alert, Button, Form } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  OperationalFormActions,
  OperationalFormDetails,
  OperationalPage,
  OperationalPageHeader,
  OperationalStatePanel
} from '@/shared/operational-page';
import formLayout from '@/shared/operational-page/operational-form.module.css';

import type {
  EntityCatalogSuggestions,
  EntityEditorDraft,
  EntityEditorErrors,
  EntityEditorField,
  LinkedServiceIdentity
} from '../model/entity-editor-contract';
import {
  EntityClassificationFields,
  EntityDeploymentFields,
  EntityManagementFields
} from './entity-editor-metadata-fields';
import { EntityEditorCoreFields } from './entity-editor-fields';

type EditorEvidence = { kind: 'loading' | 'missing' | 'permission' | 'unavailable' | 'error' } | { kind: 'ready' };
type SuggestionEvidence =
  { kind: 'loading' | 'unavailable' } | { kind: 'ready'; value: EntityCatalogSuggestions | undefined };
type SaveFailure = 'permission' | 'validation' | 'unavailable' | 'error';

export type EntityEditorViewProps = {
  state: {
    mode: 'new' | 'edit';
    evidence: EditorEvidence;
    suggestions: SuggestionEvidence;
    draft: EntityEditorDraft;
    stored?: EntityEditorDraft | undefined;
    catalogOnly?: boolean | undefined;
    linkedService?: LinkedServiceIdentity | undefined;
    dirty: boolean;
    errors: EntityEditorErrors;
    saving: boolean;
    saveFailure?: SaveFailure;
  };
  actions: {
    change: (field: EntityEditorField, value: string) => void;
    submit: () => EntityEditorErrors | void;
    cancel: () => void;
  };
};

export function EntityEditorView({ state, actions }: EntityEditorViewProps) {
  const { t } = useTranslation();
  const stateCopy = {
    loading: { kind: 'loading', title: t('entity.loading') },
    missing: { kind: 'empty', title: t('common.notFound.description') },
    permission: { kind: 'permission', title: t('entity.editor.saveFailure.permission') },
    unavailable: { kind: 'unavailable', title: t('common.unavailable') },
    error: { kind: 'error', title: t('common.routeError.description') }
  } as const;
  return (
    <OperationalPage mode="form">
      <OperationalPageHeader
        description={
          state.evidence.kind === 'ready' && state.linkedService
            ? t('entity.editor.linkedHint', { action: t('serviceAssignment.action') })
            : undefined
        }
        title={t(state.mode === 'new' ? 'entity.editor.manualTitle' : 'entity.editor.editTitle')}
      />
      {state.evidence.kind === 'ready' ? (
        <>
          {state.suggestions.kind === 'unavailable' ? (
            <Alert showIcon type="info" message={t('entity.editor.suggestionsUnavailable')} />
          ) : null}
          {state.saveFailure ? (
            <Alert showIcon type="error" message={t(`entity.editor.saveFailure.${state.saveFailure}`)} />
          ) : null}
          <ReadyEditor state={state} actions={actions} />
        </>
      ) : (
        <OperationalStatePanel {...stateCopy[state.evidence.kind]} />
      )}
    </OperationalPage>
  );
}

function ReadyEditor({ state, actions }: EntityEditorViewProps) {
  const { t } = useTranslation();
  const managementError = (errors?: EntityEditorErrors | void) =>
    Boolean(errors?.criticality || (state.linkedService && errors?.name));
  const [management, setManagement] = useState(managementError(state.errors));
  const [classification, setClassification] = useState(Boolean(state.errors.labels));
  const groupProps = {
    type: state.draft.type,
    stored: state.stored,
    linkedService: state.linkedService,
    catalogOnly: state.catalogOnly,
    suggestions: state.suggestions.kind === 'ready' ? state.suggestions.value : undefined
  };
  const submit = () => {
    const errors = actions.submit();
    if (managementError(errors)) setManagement(true);
    if (errors?.labels) setClassification(true);
  };
  return (
    <Form<EntityEditorDraft>
      name="resource"
      layout="vertical"
      className={formLayout.form}
      disabled={state.saving}
      fields={editorFormFields(state.draft, state.errors, t)}
      onValuesChange={(changed: Partial<EntityEditorDraft>) => {
        for (const field of Object.keys(changed) as EntityEditorField[]) actions.change(field, changed[field] ?? '');
      }}
      onFinish={submit}
    >
      <EntityEditorCoreFields {...groupProps} />
      <div className={formLayout.disclosures}>
        <OperationalFormDetails label={t('entity.editor.groups.deployment')} disabled={state.saving}>
          <EntityDeploymentFields {...groupProps} />
        </OperationalFormDetails>
        <OperationalFormDetails
          label={t('entity.editor.groups.management')}
          open={management}
          onOpenChange={setManagement}
          disabled={state.saving}
          forceRender
        >
          <EntityManagementFields {...groupProps} />
        </OperationalFormDetails>
        <OperationalFormDetails
          label={t('entity.editor.groups.classification')}
          open={classification}
          onOpenChange={setClassification}
          disabled={state.saving}
          forceRender
        >
          <EntityClassificationFields invalidLabels={Boolean(state.errors.labels)} />
        </OperationalFormDetails>
      </div>
      <EditorActions state={state} actions={actions} />
    </Form>
  );
}

function EditorActions({ state, actions }: EntityEditorViewProps) {
  const { t } = useTranslation();
  return (
    <OperationalFormActions>
      <Button disabled={state.saving} onClick={() => actions.cancel()}>
        {t('common.cancel')}
      </Button>
      <Button type="primary" htmlType="submit" loading={state.saving}>
        {t(state.mode === 'new' ? 'entity.editor.register' : 'common.save')}
      </Button>
    </OperationalFormActions>
  );
}

function editorFormFields(draft: EntityEditorDraft, errors: EntityEditorErrors, t: (key: string) => string) {
  return (Object.keys(draft) as EntityEditorField[]).map(name => {
    const error = errors[name];
    const value = draft[name];
    return {
      name,
      value: (name === 'type' || name === 'criticality') && !value ? undefined : value,
      errors: error ? [t(`entity.editor.validation.${name}.${error}`)] : []
    };
  });
}
