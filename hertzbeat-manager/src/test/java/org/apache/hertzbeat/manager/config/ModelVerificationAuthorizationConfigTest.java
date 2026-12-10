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

package org.apache.hertzbeat.manager.config;

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ModelVerificationAuthorizationConfigTest {
    @ParameterizedTest
    @ValueSource(strings = {
        "hertzbeat-startup/src/main/resources/sureness.yml",
        "hertzbeat-manager/src/test/resources/sureness.yml",
        "script/sureness.yml",
        "script/docker-compose/hertzbeat-mysql-iotdb/conf/sureness.yml",
        "script/docker-compose/hertzbeat-mysql-tdengine/conf/sureness.yml",
        "script/docker-compose/hertzbeat-mysql-victoria-metrics/conf/sureness.yml",
        "script/docker-compose/hertzbeat-postgresql-greptimedb/conf/sureness.yml",
        "script/docker-compose/hertzbeat-postgresql-victoria-metrics/conf/sureness.yml"
    })
    void shipsAdminOnlyReadAndWriteRules(String configuration) throws Exception {
        List<String> rules = Files.readAllLines(root().resolve(configuration));

        assertTrue(rules.contains("  - /api/models/verifications/**===get===[admin]"), configuration);
        assertTrue(rules.contains("  - /api/models/verifications/**===post===[admin]"), configuration);
    }

    private static Path root() {
        Path current = Path.of("").toAbsolutePath();
        while (current != null && !Files.isRegularFile(current.resolve("mvnw"))) {
            current = current.getParent();
        }
        if (current == null) {
            throw new IllegalStateException("Cannot locate repository root");
        }
        return current;
    }
}
