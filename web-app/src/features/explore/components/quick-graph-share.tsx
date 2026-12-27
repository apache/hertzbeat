/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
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
import { useEvidenceCopy } from './explore-evidence-copy';

export function QuickGraphShare({ path }: { path: string | undefined }) {
  const { t } = useTranslation();
  const share = useEvidenceCopy(path ? new URL(path, window.location.origin).href : '');
  return (
    <>
      {share.status !== 'idle' && (
        <span role="status">{t(share.status === 'copied' ? 'explore.share.success' : 'explore.share.failure')}</span>
      )}
      <Button disabled={!path} onClick={() => void share.copy()}>
        {t('explore.share.exact')}
      </Button>
    </>
  );
}
