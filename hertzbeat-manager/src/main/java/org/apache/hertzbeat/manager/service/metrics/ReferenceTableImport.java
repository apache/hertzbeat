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

package org.apache.hertzbeat.manager.service.metrics;

import java.io.IOException;
import java.io.StringReader;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVRecord;
import org.apache.hertzbeat.common.observability.query.MetricReferenceJoin;

/** Parses and validates a whole replacement before opening the database write transaction. */
record ReferenceTableImport(List<String> columns, List<List<String>> rows) {
    private static final int MAX_BYTES = 8 * 1024 * 1024;
    private static final int MAX_CELLS = 1_000_000;

    static ReferenceTableImport parse(String csv, String primaryKey) {
        if (csv == null || csv.length() > MAX_BYTES || csv.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            throw invalid();
        }
        String content = csv.startsWith("\uFEFF") ? csv.substring(1) : csv;
        try (var parser = CSVFormat.RFC4180.parse(new StringReader(content))) {
            var records = parser.iterator();
            if (!records.hasNext()) { throw invalid(); }
            List<String> columns = records.next().toList();
            int primary = columns.indexOf(primaryKey);
            if (primary < 0 || columns.size() > MetricReferenceJoin.MAX_COLUMNS || new HashSet<>(columns).size() != columns.size()
                    || !columns.stream().allMatch(MetricReferenceJoin::validTag)) {
                throw invalid();
            }
            List<List<String>> rows = new ArrayList<>();
            var keys = new HashSet<String>();
            while (records.hasNext()) {
                CSVRecord row = records.next();
                if (row.size() != columns.size() || row.get(primary).isBlank() || !keys.add(row.get(primary))
                        || (long) (rows.size() + 1) * columns.size() > MAX_CELLS
                        || row.stream().anyMatch(v -> v.length() > 512 || v.indexOf('\0') >= 0)) {
                    throw invalid();
                }
                rows.add(row.toList());
            }
            return new ReferenceTableImport(columns, rows);
        } catch (IOException | UncheckedIOException error) {
            throw invalid();
        }
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("invalid_reference_table_csv");
    }
}
