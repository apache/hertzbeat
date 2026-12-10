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
import { Alert, Button, Segmented } from 'antd';
import { useTranslation } from 'react-i18next';

type Props = {
  busy: boolean;
  authoring: { error: string; open: boolean; show: () => void; close: () => void; undo: () => void; canUndo: boolean };
};
export function AuthoringActions({ busy, authoring }: Props) {
  const { t } = useTranslation();
  return (
    <>
      {authoring.error && !authoring.open && <Alert type="error" message={t(authoring.error)} />}
      <Segmented
        aria-label={t('inspection.authoring.mode')}
        disabled={busy}
        value={authoring.open ? 'request' : 'manual'}
        options={[
          { value: 'request', label: t('inspection.authoring.edit') },
          { value: 'manual', label: t('inspection.authoring.manual') }
        ]}
        onChange={value => (value === 'request' ? authoring.show() : authoring.close())}
      />
      {authoring.canUndo && (
        <Button disabled={busy} onClick={authoring.undo}>
          {t('inspection.authoring.undo')}
        </Button>
      )}
    </>
  );
}
