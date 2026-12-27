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

import java.util.Arrays;
import java.util.Set;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.Location;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.flyway.autoconfigure.FlywayConfigurationCustomizer;
import org.springframework.boot.flyway.autoconfigure.FlywayMigrationInitializer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Runs Flyway before JPA so empty databases use the current baseline migration. */
@Configuration
@ConditionalOnProperty(prefix = "spring.flyway", name = "enabled", havingValue = "true")
public class FlywayConfiguration {

    private static final String MIGRATION_PREFIX = "classpath:db/migration/";

    private static final Set<String> VENDORS = Set.of("h2", "mysql", "postgresql");

    /** Reject unresolved vendor locations before an empty scan can masquerade as a successful migration. */
    @Bean
    public FlywayConfigurationCustomizer migrationLocationCustomizer() {
        return configuration -> {
            // Boot resolves {vendor} before customizers. Never reintroduce a literal placeholder:
            // Flyway itself would silently scan an empty location and skip all migrations.
            var vendors = Arrays.stream(configuration.getLocations())
                    .map(Location::getDescriptor)
                    .filter(location -> location.startsWith(MIGRATION_PREFIX))
                    .map(location -> location.substring(MIGRATION_PREFIX.length()))
                    .toList();
            if (vendors.size() != 1 || !VENDORS.contains(vendors.getFirst())) {
                throw new IllegalArgumentException("Expected exactly one resolved HertzBeat migration vendor");
            }
            // Refuse a missing location or a database from a newer release before JPA mutates it.
            configuration.failOnMissingLocations(true).ignoreMigrationPatterns(new String[0]);
        };
    }

    /** Spring Boot registers callback beans on the same Flyway instance used before JPA. */
    @Bean
    public H2LegacyHistoryIndexCallback h2LegacyHistoryIndexCallback() {
        return new H2LegacyHistoryIndexCallback();
    }

    /** Retains an explicit initializer while preserving Spring Boot's migrate-before-JPA contract. */
    @Bean
    public FlywayMigrationInitializer flywayInitializer(Flyway flyway) {
        return new FlywayMigrationInitializer(flyway);
    }
}
