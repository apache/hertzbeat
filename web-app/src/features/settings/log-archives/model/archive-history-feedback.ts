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

import { ApiMessageError } from '@/core/http/api-message';

export function archiveHistoryError(error: unknown) {
  if (error instanceof ApiMessageError) {
    switch (error.message) {
      case 'archive_search_limit':
        return 'archiveHistory.limit';
      case 'invalid_archive_search':
        return 'archiveHistory.invalid';
      case 'archive_destination_unconfigured':
        return 'logArchives.unconfigured';
      case 'archive_read_unavailable':
        return 'archiveHistory.readFailed';
      case 'archive_view_unavailable':
        return 'archiveHistory.expired';
      case 'archive_view_changed':
        return 'archiveHistory.changed';
    }
    if (error.status === 401 || error.status === 403) return 'common.permission.roleRequiredDescription';
  }
  return 'archiveHistory.failed';
}
