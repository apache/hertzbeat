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
import { ApiMessageError } from '@/core/http/api-message';

/** Only machine diagnostics are displayed; arbitrary response text may contain input. */
export function inspectionWriteErrorCode(error: unknown): string {
  if (!(error instanceof ApiMessageError)) return 'CLIENT_CONTRACT_ERROR';
  const code = error.message.match(
    /\b(?:INVALID_PLAN|INVALID_GROUP|INVALID_TARGET|INVALID_CREDENTIAL|UNSUPPORTED_PLAN|UNSUPPORTED_GROUP|MISSING_REUSABLE|RAW_SECRET|CREDENTIAL_RESOLVER|PLAN_VERSION_CONFLICT|PLAN_RUN_ACTIVE|PLAN_RUN_NOT_ACTIVE|PLAN_VARIABLE_UNDEFINED)[A-Z_]*\b/
  )?.[0];
  if (code) return code;
  return error.status ? `HTTP_${error.status}` : 'CONNECTION_UNAVAILABLE';
}
