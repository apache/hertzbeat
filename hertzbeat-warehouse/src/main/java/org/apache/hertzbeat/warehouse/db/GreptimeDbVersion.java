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

package org.apache.hertzbeat.warehouse.db;

import java.lang.module.ModuleDescriptor.Version;

/** The storage contract used by HertzBeat's native OTLP tables. */
public final class GreptimeDbVersion {
    public static final String QUERY = "SELECT version() AS server_version";
    private static final Version MINIMUM = Version.parse("1.3.1");

    private GreptimeDbVersion() {
    }

    public static boolean supported(String version) {
        return version != null && version.matches("[0-9]+\\.[0-9]+\\.[0-9]+([-+][0-9A-Za-z.-]+)?")
                && Version.parse(version).compareTo(MINIMUM) >= 0;
    }
}
