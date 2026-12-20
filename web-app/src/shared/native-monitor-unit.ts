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

/** Older Linux script templates advertised Mb for the MiB values returned by free -m. */
export function nativeMonitorUnit<T extends string | null | undefined>(
  app: string | null,
  group: string,
  field: string,
  unit: T
) {
  return unit === 'Mb' &&
    (app === 'linux_script' || app === 'linux_host_resources') &&
    group === 'memory' &&
    ['total', 'used', 'free', 'buff_cache', 'available'].includes(field)
    ? 'MiB'
    : unit;
}
