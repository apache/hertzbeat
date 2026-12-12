/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/** Manual scopes may only create their page and establish its initial DOM readiness. */
export function manualOnlyBootstrap(flow, task) {
  return Boolean(flow && task && !flow.ready && Array.isArray(task.steps) && task.steps.length === 0
    && !task.login && !task.session && !task.cache
    && (task.phase === 'open' && !flow.browser && task.manualOnly === true
      || task.phase === 'ready' && flow.browser && flow.manualOnly === true));
}
