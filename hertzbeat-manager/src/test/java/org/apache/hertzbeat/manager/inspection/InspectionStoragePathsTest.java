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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;

import java.nio.file.Path;

class InspectionStoragePathsTest {
    @TempDir Path home;

    @Test
    void explicitHomeThenInstallationThenWorkingDirectory() {
        var env = new MockEnvironment().withProperty("user.dir", home.toString());
        assertEquals(home, InspectionStoragePaths.home(env));
        env.setProperty("hertzbeat.internal.installation-root", "installation");
        assertEquals(home.resolve("installation"), InspectionStoragePaths.home(env));
        env.setProperty("HERTZBEAT_HOME", "explicit");
        assertEquals(home.resolve("explicit"), InspectionStoragePaths.home(env));
    }

    @Test
    void blankConfigurationFailsClosedInsteadOfUsingTemporaryStorage() {
        var env =
                new MockEnvironment()
                        .withProperty("user.dir", home.toString())
                        .withProperty("HERTZBEAT_HOME", " ");
        assertThrows(IllegalArgumentException.class, () -> InspectionStoragePaths.home(env));
        var blankInstallation =
                new MockEnvironment()
                        .withProperty("user.dir", home.toString())
                        .withProperty("hertzbeat.internal.installation-root", "");
        assertThrows(
                IllegalArgumentException.class,
                () -> InspectionStoragePaths.home(blankInstallation));
    }

    @Test
    void webContextAndRestartCannotRedirectDurableFilesIntoServletDocbase() throws Exception {
        String artifact = null;
        String run = java.util.UUID.randomUUID().toString();
        for (String docbase :
                new String[] {"temporary-first-docbase", "temporary-second-docbase"}) {
            try (var context = new AnnotationConfigWebApplicationContext()) {
                context.setEnvironment(
                        new MockEnvironment()
                                .withProperty("user.dir", home.resolve("working").toString())
                                .withProperty(
                                        "hertzbeat.internal.installation-root", home.toString()));
                context.setServletContext(new MockServletContext(home.resolve(docbase).toString()));
                context.register(
                        Database.class,
                        InspectionActionStore.class,
                        InspectionRetiredAttempts.class,
                        InspectionDeletionJournal.class,
                        InspectionHistoryInventory.class);
                context.refresh();
                var store = context.getBean(InspectionActionStore.class);
                if (artifact == null)
                    artifact =
                            store.write(
                                    run,
                                    "synthetic-persistent-report"
                                            .getBytes(java.nio.charset.StandardCharsets.UTF_8),
                                    "html");
                assertEquals(
                        "synthetic-persistent-report",
                        java.nio.file.Files.readString(store.read(run, artifact)));
                assertEquals(
                        home.resolve("data/inspection-artifacts"),
                        ReflectionTestUtils.getField(
                                context.getBean(InspectionActionStore.class), "root"));
                assertEquals(
                        home.resolve("data/inspection-retired-attempts"),
                        ReflectionTestUtils.getField(
                                context.getBean(InspectionRetiredAttempts.class), "root"));
                assertEquals(
                        home.resolve("data/inspection-deletions"),
                        ReflectionTestUtils.getField(
                                context.getBean(InspectionDeletionJournal.class), "root"));
                assertEquals(
                        home.resolve("data/inspection-artifacts"),
                        ReflectionTestUtils.getField(
                                context.getBean(InspectionDeletionJournal.class), "artifacts"));
                assertEquals(
                        home.resolve("data/inspection-artifacts"),
                        ReflectionTestUtils.getField(
                                context.getBean(InspectionHistoryInventory.class), "artifacts"));
            }
        }
    }

    @Configuration(proxyBeanMethods = false)
    static class Database {
        @Bean
        JdbcTemplate sql() {
            return mock(JdbcTemplate.class);
        }
    }
}
