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

package org.apache.hertzbeat.manager.inspection;

import static org.junit.jupiter.api.Assertions.assertTrue;
import com.google.gson.JsonParser;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class InspectionReportServiceTest {
    @TempDir Path directory;

    @Test void includesReadableImagesAboveTheLegacyAggregateLimit() throws Exception {
        var actions = new InspectionActionStore(new org.springframework.jdbc.core.JdbcTemplate(), directory);
        var service = new InspectionReportService(null, actions);
        String run = java.util.UUID.randomUUID().toString();
        String image = actions.write(run, new byte[700 * 1024], "png");
        var report = JsonParser.parseString("{\"checks\":[{\"outcome\":\"PASSED\",\"screenshotRef\":\"%s\"}]}".formatted(image)).getAsJsonObject();
        String html = new String(service.file(run, report), StandardCharsets.UTF_8);
        assertTrue(html.contains("data:image/png;base64,"));
    }
}
