/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 * http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.manager.inspection;

import org.apache.hertzbeat.manager.setup.config.SetupInstallationPaths;
import org.springframework.core.env.Environment;

import java.nio.file.Path;

/** Resolve durable storage as filesystem paths, never as servlet-context resources. */
final class InspectionStoragePaths {
    private InspectionStoragePaths() {}

    static Path home(Environment environment) {
        String working = environment.getProperty("user.dir", System.getProperty("user.dir"));
        Path directory = path(working).toAbsolutePath().normalize();
        String configured = environment.getProperty("HERTZBEAT_HOME");
        if (configured == null)
            configured = environment.getProperty(SetupInstallationPaths.ROOT_PROPERTY);
        if (configured == null) return directory;
        return directory.resolve(path(configured)).normalize();
    }

    private static Path path(String value) {
        if (value == null || value.isBlank())
            throw new IllegalArgumentException("INSPECTION_STORAGE_HOME_INVALID");
        return Path.of(value);
    }
}
