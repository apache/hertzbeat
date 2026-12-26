/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  OperationalPage,
  OperationalResultRegion,
  OperationalStatePanel,
  OperationalFormActions
} from '@/shared/operational-page';
import { PipelineHeader } from '../components/pipeline-header';
import { PipelineFields } from '../components/pipeline-fields';
import { PipelineList } from '../components/pipeline-list';
import { PipelinePreview } from '../components/pipeline-preview';
import { usePipelineDraft } from '../controller/use-pipeline-draft';
import { pipelineError, usePipelineOwner, usePipelinePolicy } from '../controller/use-pipeline-policy';
import { draftPipeline, reorder, type Pipeline, type PipelinePolicy } from '../model/log-pipeline';
import styles from '../components/log-pipelines.module.css';

export function LogPipelinesPage() {
  const { t } = useTranslation();
  const owner = usePipelineOwner();
  if (!owner) return <OperationalStatePanel kind="permission" title={t('common.permission.roleRequiredTitle')} />;
  return <PipelineWorkspace key={JSON.stringify([owner.workspace, owner.reader])} {...owner} />;
}

function PipelineWorkspace({ workspace, reader }: { workspace: string; reader: string }) {
  const { t } = useTranslation();
  const model = usePipelinePolicy(workspace, reader);
  const { current, base } = model;
  const loadError = pipelineError(current.error, 'logPipelines.loadFailed');
  if (loadError === 'common.permission.roleRequiredDescription')
    return (
      <OperationalStatePanel
        kind="permission"
        title={t('common.permission.roleRequiredTitle')}
        description={t(loadError)}
      />
    );
  return (
    <div data-testid="log-pipelines-page">
      <OperationalPage>
        <PipelineHeader
          loading={current.isFetching}
          saving={model.saving}
          editable={current.isSuccess && !base}
          refresh={() => void current.refetch()}
          edit={model.edit}
        />
        <OperationalResultRegion>
          {loadError && <p role="alert">{t(loadError)}</p>}
          {!current.data && current.isPending && <OperationalStatePanel kind="loading" title={t('common.loading')} />}
          {model.stale && (
            <p role="alert" data-testid="pipeline-conflict">
              {t('logPipelines.conflict')}
            </p>
          )}
          {model.failure && !model.stale && <p role="alert">{t(model.failure)}</p>}
          {base && (
            <PipelineEditor
              base={base}
              saving={model.saving}
              stale={model.stale}
              cancel={model.cancel}
              save={model.save}
            />
          )}
          {!base && current.data && <PipelineList pipelines={current.data.pipelines} />}
        </OperationalResultRegion>
      </OperationalPage>
    </div>
  );
}

function PipelineEditor({
  base,
  saving,
  stale,
  cancel,
  save
}: {
  base: PipelinePolicy;
  saving: boolean;
  stale: boolean;
  cancel: () => void;
  save: (pipelines: Pipeline[]) => void;
}) {
  const { t } = useTranslation();
  const draft = usePipelineDraft(base.workspace, base.pipelines);
  const canSave = !stale && !saving && JSON.stringify(base.pipelines) !== JSON.stringify(draft.values);
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        if (canSave) save(draft.values);
      }}
    >
      <fieldset className={styles.editor} disabled={saving}>
        {draft.rows.map((row, index) => (
          <PipelineFields
            key={row.key}
            row={row}
            index={index}
            count={draft.rows.length}
            change={next => draft.update(draft.rows.map(item => (item.key === row.key ? next : item)))}
            order={action => draft.update(reorder(draft.rows, index, action))}
          />
        ))}
        <Button
          data-testid="pipeline-add"
          disabled={draft.rows.length >= 20}
          onClick={() => draft.update([...draft.rows, draftPipeline()])}
        >
          {t('logPipelines.addPipeline')}
        </Button>
        <PipelinePreview {...draft} />
      </fieldset>
      <OperationalFormActions>
        <Button data-testid="pipeline-cancel" disabled={saving} onClick={cancel}>
          {t('common.cancel')}
        </Button>
        <Button data-testid="pipeline-save" type="primary" htmlType="submit" loading={saving} disabled={!canSave}>
          {t('common.save')}
        </Button>
      </OperationalFormActions>
    </form>
  );
}
