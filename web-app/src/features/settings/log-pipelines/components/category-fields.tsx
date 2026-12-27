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

import { Button, Input } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { reorder, type CategoryProcessor, type LogCategory, type OrderAction } from '../model/log-pipeline';
import { OrderActions } from './order-actions';
import styles from './log-pipelines.module.css';

type RowProps = {
  item: LogCategory;
  index: number;
  count: number;
  update: (field: keyof LogCategory, text: string) => void;
  order: (action: OrderAction) => void;
};

function CategoryRow({ item, index, count, update, order }: RowProps) {
  const { t } = useTranslation();
  return (
    <li>
      <div
        className={styles.fields}
        role="group"
        data-testid="category-row"
        aria-label={t('logPipelines.categoryN', { n: index + 1 })}
      >
        <label>
          {t('logPipelines.categoryName')}
          <Input
            required
            maxLength={100}
            data-testid="category-name"
            value={item.name}
            onChange={event => update('name', event.target.value)}
          />
        </label>
        <label>
          {t('logPipelines.query')}
          <Input
            required
            maxLength={1024}
            data-testid="category-query"
            value={item.query}
            onChange={event => update('query', event.target.value)}
          />
        </label>
        <OrderActions kind="category" index={index} count={count} disableRemove={count === 1} change={order} />
      </div>
    </li>
  );
}

export function CategoryFields({
  value,
  change
}: {
  value: CategoryProcessor;
  change: (next: CategoryProcessor) => void;
}) {
  const { t } = useTranslation();
  const { categories } = value;
  const [keys, setKeys] = useState(() => categories.map(() => crypto.randomUUID()));
  const update = (index: number, field: keyof LogCategory, text: string) =>
    change({ ...value, categories: categories.map((item, i) => (i === index ? { ...item, [field]: text } : item)) });
  const order = (index: number, action: OrderAction) => {
    setKeys(reorder(keys, index, action));
    change({ ...value, categories: reorder(categories, index, action) });
  };
  return (
    <div className={styles.categories}>
      <ol>
        {categories.map((item, index) => (
          <CategoryRow
            key={keys[index]}
            item={item}
            index={index}
            count={categories.length}
            update={(field, text) => update(index, field, text)}
            order={action => order(index, action)}
          />
        ))}
      </ol>
      <Button
        size="small"
        data-testid="category-add"
        disabled={categories.length >= 100}
        onClick={() => {
          setKeys([...keys, crypto.randomUUID()]);
          change({ ...value, categories: [...categories, { name: '', query: '' }] });
        }}
      >
        {t('logPipelines.addCategory')}
      </Button>
    </div>
  );
}
