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

import { useContext, useState } from 'react';
import { useCurrentEntity } from '@flowgram.ai/free-layout-editor';
import { ResourceNavigationContext } from './resource-navigation-context';
import { Alert, Button, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import { useModelProfileSelection } from '@/features/model-center/selection';
import { NodeField } from './inspection-node-fields';
import { stopCanvasEvent } from './node-field-values';

type ModelFieldProps = {
  data: Record<string, unknown>;
  update: (data: Record<string, unknown>) => void;
  capability: 'VISION' | 'LANGUAGE';
  required?: boolean;
};
export function ModelProfileField(props: ModelFieldProps) {
  const node = useCurrentEntity();
  return <NodeModelProfileField {...props} nodeId={node.id} buttonType="link" />;
}
export function NodeModelProfileField({
  data,
  update,
  capability,
  nodeId,
  required = true,
  buttonType
}: ModelFieldProps & { nodeId: string; buttonType: 'link' | 'default' }) {
  const { t } = useTranslation();
  const navigation = useContext(ResourceNavigationContext);
  const [open, setOpen] = useState(false);
  const selected = typeof data.modelProfile === 'string' ? data.modelProfile.trim() : '';
  const loadProfiles = required || Boolean(selected) || open;
  const profiles = useModelProfileSelection(capability, loadProfiles);
  return (
    <NodeField label={t('modelCenter.profiles')} required={required}>
      {loadProfiles && profiles.failed && <Alert type="error" message={t('modelCenter.failed')} />}
      <Select
        aria-label={t('modelCenter.profiles')}
        aria-required={required}
        allowClear={!required}
        style={{ width: '100%' }}
        value={selected || undefined}
        onOpenChange={setOpen}
        onMouseDown={stopCanvasEvent}
        onClick={stopCanvasEvent}
        onChange={modelProfile => update({ modelProfile })}
        status={required && !selected ? 'error' : ''}
        options={profiles.options}
      />
      {navigation?.openModels && (
        <Button type={buttonType} size="small" onClick={() => navigation.openModels?.(nodeId)}>
          {t('modelCenter.title')}
        </Button>
      )}
    </NodeField>
  );
}
