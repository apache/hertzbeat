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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import java.util.List;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

class FlywayConfigurationTest {

    @Test
    void requiresOneResolvedReleaseLocation() {
        var customizer = new FlywayConfiguration().migrationLocationCustomizer();
        for (String vendor : List.of("h2", "mysql", "postgresql")) {
            String path = "classpath:db/migration/" + vendor;
            var configuration = Flyway.configure().locations(path);
            customizer.customize(configuration);
            assertEquals(1, configuration.getLocations().length);
            assertEquals(path, configuration.getLocations()[0].getDescriptor());
            assertTrue(configuration.isFailOnMissingLocations());
            assertEquals(0, configuration.getIgnoreMigrationPatterns().length);
        }
        var withAdditionalScripts = Flyway.configure().locations("classpath:db/migration/h2", "classpath:deployment");
        customizer.customize(withAdditionalScripts);
        assertEquals("classpath:deployment", withAdditionalScripts.getLocations()[1].getDescriptor());
        for (String[] locations : new String[][] {
                {"classpath:db/migration/{vendor}"}, {"classpath:db/migration/oracle"},
                {"classpath:other"}, {"classpath:db/migration/h2", "classpath:db/migration/mysql"}}) {
            var configuration = Flyway.configure().locations(locations);
            assertThrows(IllegalArgumentException.class, () -> customizer.customize(configuration));
        }
    }

    @Test
    void migratesBeforeJpaInsteadOfWaitingForHibernateSchemaMutation() throws Exception {
        Flyway flyway = mock(Flyway.class);

        new FlywayConfiguration().flywayInitializer(flyway).afterPropertiesSet();

        verify(flyway).migrate();
    }
}
