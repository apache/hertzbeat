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

package org.apache.hertzbeat.manager.test;

import java.nio.file.Path;
import java.util.UUID;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

/**
 * Creates isolated H2 databases from the public B200 metadata schema.
 */
public final class PublicB200Schema {
    private static final ClassPathResource H2_B200 =
            new ClassPathResource("db/migration/h2/B200__current_schema.sql");

    private PublicB200Schema() {
    }

    public static DriverManagerDataSource fresh(String databasePrefix) {
        return create("jdbc:h2:mem:" + databasePrefix + "-" + UUID.randomUUID());
    }

    public static DriverManagerDataSource freshFile(Path database) {
        return create("jdbc:h2:file:" + database.toAbsolutePath());
    }

    private static DriverManagerDataSource create(String baseUrl) {
        var source = new DriverManagerDataSource(baseUrl + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        new ResourceDatabasePopulator(H2_B200).execute(source);
        return source;
    }
}
