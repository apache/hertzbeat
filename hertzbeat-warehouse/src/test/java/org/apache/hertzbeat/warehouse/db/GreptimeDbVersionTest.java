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

import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * HertzBeat does not start with an unsupported GreptimeDB, so the Compose file must keep up with the minimum version.
 */
class GreptimeDbVersionTest {
    private static final Path COMPOSE_FILE = Path.of("..", "script", "docker-compose",
            "hertzbeat-postgresql-greptimedb", "docker-compose.yaml");
    private static final Pattern IMAGE = Pattern.compile("image:\\s*greptime/greptimedb:v(\\S+)");

    @Test
    void composeFileUsesSupportedVersion() throws IOException {
        Matcher image = IMAGE.matcher(Files.readString(COMPOSE_FILE));
        assertTrue(image.find(), () -> "No GreptimeDB image found in " + COMPOSE_FILE);
        assertTrue(GreptimeDbVersion.supported(image.group(1)),
                () -> "HertzBeat does not support GreptimeDB " + image.group(1) + " from " + COMPOSE_FILE);
    }
}
