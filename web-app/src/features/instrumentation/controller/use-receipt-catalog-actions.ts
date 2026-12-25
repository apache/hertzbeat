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

import { useSession } from '@/core/auth/session-context';
import { useEntityRegistration } from '@/features/entity/queries';
import { useObservedService } from '@/features/services';
import type { SetupDraft } from '../model/instrumentation-setup';
import { catalogReceipt } from '../model/catalog-receipt';
import type { DetectionResponse } from '../model/instrumentation-v2-contract';
import type { ReceiptCatalogActionsView } from '../model/receipt-catalog-actions-model';

export function useReceiptCatalogActions(detection: DetectionResponse | undefined, parameters?: SetupDraft) {
  const { session } = useSession();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const receipt = receiptForDetection(detection, timeZone, parameters);
  const { read: observation } = useObservedService(receipt?.scope);
  const access = receiptAccess(session, observation.data);
  const registration = useEntityRegistration({
    scope: receipt?.scope,
    workspaceId: session?.workspaceId ?? '',
    timeZone,
    canWrite: access.canWrite,
    onApplied: () => void observation.refetch()
  });
  return receipt
    ? ({
        ...receipt,
        entityId: observation.data?.entity?.id,
        review: access.review,
        registration
      } satisfies ReceiptCatalogActionsView)
    : undefined;
}

function receiptForDetection(detection: DetectionResponse | undefined, timeZone: string, parameters?: SetupDraft) {
  return detection ? catalogReceipt(detection, timeZone, parameters) : undefined;
}

function receiptAccess(
  session: ReturnType<typeof useSession>['session'],
  row: ReturnType<typeof useObservedService>['read']['data']
) {
  const review = Boolean(row?.registrationConflict || row?.registrationDetached);
  const canWrite = Boolean(row && !row.entity && !review && session?.workspaceId && session.roles.includes('ADMIN'));
  return { review, canWrite };
}
