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

package org.apache.hertzbeat.warehouse.store.history.tsdb.greptime;

import java.math.BigInteger;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import org.apache.hertzbeat.warehouse.constants.WarehouseConstants;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.springframework.beans.factory.ObjectProvider;

/** Effective native table TTL in the database selected by the current telemetry source. */
public enum GreptimeTableRetention {
    METRICS("greptime_physical_table"),
    TRACES(WarehouseConstants.TRACE_TABLE_NAME);

    private static final String OPTIONS = """
            SELECT s.options AS database_options, t.create_options AS physical_options,
                   CAST(CAST(now() AS TIMESTAMP(9)) AS BIGINT) AS now_ns
            FROM information_schema.schemata s LEFT JOIN information_schema.tables t
              ON t.table_catalog=s.catalog_name AND t.table_schema=s.schema_name AND t.table_name='%s'
            WHERE s.catalog_name='greptime' AND s.schema_name=current_schema()
            """;
    private static final Pattern DATABASE_TTL = Pattern.compile("(?m)^'ttl'='([^'\\r\\n]+)'$");
    // Native create_options prints write_buffer_size, then ttl, then other options. Ignore TTL-like text in later values.
    private static final Pattern PHYSICAL_TTL = Pattern.compile("^(?:write_buffer_size=\\S+ )?ttl=(.+?)(?= [^\\s=]+=|$)");
    private static final Pattern PART = Pattern.compile("([0-9]+)([a-zµ]+)");
    private static final BigInteger MAX_NANOS = BigInteger.valueOf(Long.MAX_VALUE);
    private static final Map<String, Long> UNITS = Map.ofEntries(
            Map.entry("year", TimeUnit.SECONDS.toNanos(31_557_600)), Map.entry("years", TimeUnit.SECONDS.toNanos(31_557_600)),
            Map.entry("month", TimeUnit.SECONDS.toNanos(2_630_016)), Map.entry("months", TimeUnit.SECONDS.toNanos(2_630_016)),
            Map.entry("day", TimeUnit.DAYS.toNanos(1)), Map.entry("days", TimeUnit.DAYS.toNanos(1)),
            Map.entry("h", TimeUnit.HOURS.toNanos(1)), Map.entry("m", TimeUnit.MINUTES.toNanos(1)),
            Map.entry("s", TimeUnit.SECONDS.toNanos(1)), Map.entry("ms", 1_000_000L),
            Map.entry("us", 1_000L), Map.entry("µs", 1_000L), Map.entry("ns", 1L));

    private final String table;

    GreptimeTableRetention(String table) {
        this.table = table;
    }

    public long nanos(GreptimeSqlQueryExecutor executor) {
        return retention(metadata(executor));
    }

    public boolean isWindowExpired(ObjectProvider<GreptimeSqlQueryExecutor> provider, long endMillis) {
        try {
            var executor = provider.getIfAvailable();
            return executor != null && precedesRetention(metadata(executor), endMillis);
        } catch (RuntimeException unavailable) {
            // An unreadable policy cannot explain an otherwise successful empty lookup.
            return false;
        }
    }

    private static boolean precedesRetention(Map<String, Object> row, long endMillis) {
        if (!(row.get("now_ns") instanceof Long now) || now <= 0 || row.get("physical_options") == null) {
            return false;
        }
        long cutoff = now - retention(row);
        return endMillis < TimeUnit.NANOSECONDS.toMillis(cutoff);
    }

    private Map<String, Object> metadata(GreptimeSqlQueryExecutor executor) {
        var rows = executor.executeStrict(OPTIONS.formatted(table));
        if (rows.size() != 1 || !(rows.getFirst().get("database_options") instanceof String)
                || !rows.getFirst().containsKey("physical_options")) {
            throw new IllegalStateException("Missing native retention metadata");
        }
        // Ambiguous trace options cannot prove expiry from the database default.
        Object physical = rows.getFirst().get("physical_options");
        if (this == TRACES && physical instanceof String options && options.contains("ttl=")
                && !PHYSICAL_TTL.matcher(options).find()) {
            throw new IllegalArgumentException("Unrecognized native trace table TTL");
        }
        return rows.getFirst();
    }

    private static long retention(Map<String, Object> row) {
        return effective((String) row.get("database_options"), (String) row.get("physical_options"));
    }

    public static long effective(String database, String physical) {
        var tableTtl = PHYSICAL_TTL.matcher(physical == null ? "" : physical);
        var dbTtl = DATABASE_TTL.matcher(database);
        String ttl = tableTtl.find() ? tableTtl.group(1) : dbTtl.find() ? dbTtl.group(1) : "forever";
        if ("forever".equals(ttl)) {
            return Long.MAX_VALUE;
        }
        if ("instant".equals(ttl)) {
            return 0;
        }
        BigInteger nanos = BigInteger.ZERO;
        for (String part : ttl.split(" ")) {
            var token = PART.matcher(part);
            if (!token.matches() || !UNITS.containsKey(token.group(2))) {
                throw new IllegalArgumentException("Unrecognized native TTL");
            }
            nanos = nanos.add(new BigInteger(token.group(1)).multiply(BigInteger.valueOf(UNITS.get(token.group(2)))));
        }
        return nanos.signum() == 0 ? Long.MAX_VALUE : nanos.min(MAX_NANOS).longValueExact();
    }
}
