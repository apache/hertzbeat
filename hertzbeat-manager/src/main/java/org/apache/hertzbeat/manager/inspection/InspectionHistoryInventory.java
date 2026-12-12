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

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Read-only cleanup inventory. No documents, secrets, paths or deletion operations are returned. */
@Service
public class InspectionHistoryInventory {
    private final JdbcTemplate sql;
    private final Path artifacts;

    @Autowired
    public InspectionHistoryInventory(JdbcTemplate sql, Environment environment) {
        this(sql, InspectionStoragePaths.home(environment));
    }

    public InspectionHistoryInventory(JdbcTemplate sql, Path home) {
        this.sql = sql;
        artifacts = home.toAbsolutePath().normalize().resolve("data/inspection-artifacts");
    }

    public View read() {
        var counts = new LinkedHashMap<String, Long>();
        for (String table : new String[]{"workflow", "workflow_version", "workflow_run", "workflow_event", "action",
                "schedule", "schedule_occurrence", "editor_checkpoint"}) {
            counts.put(table, count("select count(*) from hzb_inspection_" + table));
        }
        counts.put("visible_plans", count("select count(*) from hzb_inspection_workflow where draft_version>0"));
        counts.put("hidden_trial_owners", count("select count(*) from hzb_inspection_workflow where draft_version=0"));
        counts.put("trial_versions", count("select count(*) from hzb_inspection_workflow_version where revision_number<0"));
        counts.put("active_runs", count("select count(*) from hzb_inspection_workflow_run where active_workflow is not null"));
        counts.put("trial_checkpoints", count("select count(*) from hzb_inspection_editor_checkpoint c"
                + " where exists (select 1 from hzb_inspection_workflow_run r where r.id=c.id)"));
        counts.put("unattached_checkpoints", count("select count(*) from hzb_inspection_editor_checkpoint where workflow_id is null"));
        return new View(Map.copyOf(counts), files(), false, true);
    }

    private long count(String query) { return sql.queryForObject(query, Long.class); }

    private FilesView files() {
        var counts = new LinkedHashMap<String, Long>();
        long bytes = 0;
        if (!Files.exists(artifacts, LinkOption.NOFOLLOW_LINKS)) return new FilesView("AVAILABLE", Map.of(), 0);
        if (Files.isSymbolicLink(artifacts)) return new FilesView("UNAVAILABLE", Map.of(), 0);
        try (var paths = Files.walk(artifacts, 2)) {
            var iterator = paths.iterator();
            while (iterator.hasNext()) {
                Path path = iterator.next();
                if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS)) continue;
                String name = path.getFileName().toString();
                if (!name.matches("[a-f0-9-]{36}\\.(png|json|html|eml)")) continue;
                counts.merge(name.substring(name.lastIndexOf('.') + 1), 1L, Long::sum);
                bytes += Files.size(path);
            }
            return new FilesView("AVAILABLE", Map.copyOf(counts), bytes);
        } catch (IOException unavailable) { return new FilesView("UNAVAILABLE", Map.of(), 0); }
    }

    /** Counts are a live observation, not a deletion authorization or consistent backup. */
    public record View(Map<String, Long> counts, FilesView files, boolean productRestoreAvailable,
                       boolean replayProtectionRequired) { }

    /** Physical file metadata excludes document content and private paths. */
    public record FilesView(String status, Map<String, Long> counts, long bytes) { }
}
