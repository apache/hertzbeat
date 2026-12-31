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

package org.apache.hertzbeat.collector.collect.prometheus.parser;

import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class OnlineParserTest {

    @Disabled // Disabled due to the fact that the URL is not reachable unless you have the Prometheus server running
    @Test
    void parseMetrics() throws Exception {
        URL url = new URL("http://localhost:9090/metrics");
        InputStream inputStream = url.openStream();
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap);
    }

    @Disabled // because unless you have already saved the locally tested files
    @Test
    void parseTestFile() throws Exception {
        InputStream inputStream = this.getClass().getClassLoader().getResourceAsStream("test_file.txt");
        assertNotNull(inputStream, "Failed to load test_file.txt resource");
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap);
    }


    @Test
    void parseMetrics2() throws Exception {
        String str = """
                # HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.
                # TYPE go_gc_duration_seconds summary
                jvm_gc_pause_seconds_count{action="end of major GC",cause="Metadata GC Threshold",} 1.0
                jvm_gc_pause_seconds_sum{action="end of major GC",cause="Metadata GC Threshold",} 0.139
                jvm_gc_pause_seconds_count{action="end of minor GC",cause="Metadata GC Threshold",} 1.0
                jvm_gc_pause_seconds_sum{action="end of minor GC",cause="Metadata GC Threshold",} 0.02
                jvm_gc_pause_seconds_count{action="end of minor GC",cause="Allocation Failure",} 5.0
                jvm_gc_pause_seconds_sum{action="end of minor GC",cause="Allocation Failure",} 0.082
                go_gc_duration_seconds{quantile="0"} 2.0209e-05
                go_gc_duration_seconds{quantile="0"} 2.0209e-05
                go_gc_duration_seconds{quantile="0.25"} 6.6917e-05
                go_gc_duration_seconds{quantile="0.5"} -Inf
                go_gc_duration_seconds{quantile="0.75"} +Inf
                go_gc_duration_seconds{quantile="1"} NaN
                go_gc_duration_seconds_sum 0.001134793
                go_gc_duration_seconds_count 5
                # HELP go_goroutines Number of goroutines that currently exist.
                # TYPE go_goroutines gauge
                go_goroutines 32
                # HELP go_info Information about the Go environment.
                # TYPE go_info gauge
                go_info{version="go1.21.6"} 1
                # HELP go_memstats_alloc_bytes Number of bytes allocated and still in use.
                # TYPE go_memstats_alloc_bytes gauge
                go_memstats_alloc_bytes 1.5716224e+07
                # HELP go_memstats_alloc_bytes_total Total number of bytes allocated, even if freed.
                # TYPE go_memstats_alloc_bytes_total counter
                go_memstats_alloc_bytes_total 2.0707544e+07
                # HELP go_memstats_buck_hash_sys_bytes Number of bytes used by the profiling bucket hash table.
                # TYPE go_memstats_buck_hash_sys_bytes gauge
                go_memstats_buck_hash_sys_bytes 1.457881e+06
                # HELP go_memstats_frees_total Total number of frees.
                # TYPE go_memstats_frees_total counter
                go_memstats_frees_total 50438
                # HELP go_memstats_gc_sys_bytes Number of bytes used for garbage collection system metadata.
                # TYPE go_memstats_gc_sys_bytes gauge
                go_memstats_gc_sys_bytes 4.614808e+06""";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap1 = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap1);
        Map<String, Set<Double>> expected = Map.ofEntries(
                Map.entry("jvm_gc_pause_seconds_count", Set.of(1.0, 5.0)),
                Map.entry("jvm_gc_pause_seconds_sum", Set.of(0.139, 0.02, 0.082)),
                Map.entry("go_gc_duration_seconds", Set.of(2.0209e-05, 6.6917e-05,
                        Double.NEGATIVE_INFINITY, Double.POSITIVE_INFINITY, Double.NaN)),
                Map.entry("go_gc_duration_seconds_sum", Set.of(0.001134793)),
                Map.entry("go_gc_duration_seconds_count", Set.of(5.0)),
                Map.entry("go_goroutines", Set.of(32.0)),
                Map.entry("go_info", Set.of(1.0)),
                Map.entry("go_memstats_alloc_bytes", Set.of(1.5716224e+07)),
                Map.entry("go_memstats_alloc_bytes_total", Set.of(2.0707544e+07)),
                Map.entry("go_memstats_buck_hash_sys_bytes", Set.of(1.457881e+06)),
                Map.entry("go_memstats_frees_total", Set.of(50438.0)),
                Map.entry("go_memstats_gc_sys_bytes", Set.of(4.614808e+06)));
        assertEquals(expected.keySet(), metricFamilyMap1.keySet());
        expected.forEach((name, values) -> assertEquals(values, metricFamilyMap1.get(name)
                .getMetricList().stream().map(MetricFamily.Metric::getValue).collect(Collectors.toSet()), name));
    }

    @Test
    void testParseMetricsWithCrLf() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\r\n"
                + "jvm_gc_pause_seconds_count{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 1.0\r\n"
                + "jvm_gc_pause_seconds_sum{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 0.139\r\n";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());

        str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\r\n"
                + "jvm_gc_pause_seconds_count{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 1.0 1234567890\r\n"
                + "jvm_gc_pause_seconds_sum{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 0.139 1234567890\r\n";
        inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        metricFamilyMap = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithLf() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "jvm_gc_pause_seconds_count{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 1.0\n"
                + "jvm_gc_pause_seconds_sum{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 0.139\n";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());

        str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "jvm_gc_pause_seconds_count{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 1.0 1234567890\n"
                + "jvm_gc_pause_seconds_sum{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 0.139 1234567890\n";
        inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        metricFamilyMap = OnlineParser.parseMetrics(inputStream);
        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithoutFinalNewline() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\r\n"
                + "jvm_gc_pause_seconds_count{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 1.0\r\n"
                + "jvm_gc_pause_seconds_sum{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 0.139";

        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());

        str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "jvm_gc_pause_seconds_count{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 1.0\n"
                + "jvm_gc_pause_seconds_sum{action=\"end of major GC\",cause=\"Metadata GC Threshold\",} 0.139";

        inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithEmptyLabelsAndCrLf() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\r\n"
                + "jvm_gc_pause_seconds_count 1.0\r\n"
                + "jvm_gc_pause_seconds_sum{} 0.139";

        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());

    }

    @Test
    void testParseMetricsWithEmptyLabelsAndLf() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "jvm_gc_pause_seconds_count 1.0\n"
                + "jvm_gc_pause_seconds_sum{} 0.139";

        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithMixedLineEndings() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "jvm_gc_pause_seconds_count 1.0\n"
                + "jvm_gc_pause_seconds_sum{} 0.139\r\n";

        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithLfCrLineEnding() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\n\r"
                + "# TYPE go_gc_duration_seconds summary\n\r"
                + "jvm_gc_pause_seconds_count 1.0\n\r"
                + "jvm_gc_pause_seconds_sum{} 0.139\n\r";

        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithMixedLineEndingsIncludingLfCr() throws Exception {
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "jvm_gc_pause_seconds_count 1.0\n\r"
                + "jvm_gc_pause_seconds_sum{} 0.139\r\n"
                + "jvm_gc_pause_seconds_max{} 0.139\n";

        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(3, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_count");
        assertEquals("jvm_gc_pause_seconds_count", metricFamily.getName());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        MetricFamily metricFamily1 = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily1.getName());
        assertEquals(0.139, metricFamily1.getMetricList().get(0).getValue());

        MetricFamily metricFamily2 = metricFamilyMap.get("jvm_gc_pause_seconds_max");
        assertEquals("jvm_gc_pause_seconds_max", metricFamily2.getName());
        assertEquals(0.139, metricFamily2.getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsWithOnlyLfCr() throws Exception {
        String str = "jvm_gc_pause_seconds_sum 42.0\n\r";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));
        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(1, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("jvm_gc_pause_seconds_sum");
        assertEquals("jvm_gc_pause_seconds_sum", metricFamily.getName());
        assertEquals(42.0, metricFamily.getMetricList().get(0).getValue());
    }


    @Test
    void testParseMetricEscape1() throws Exception {
        // test  escape '\\'
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "windows_service_info{display_name=\"\\\\Application Layer \nGateway Service\",name=\"alg\\\\\",process_id=\"0\",run_as=\"NT AUTHORITY\\\\LocalService\"} 1\n";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));

        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(1, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("windows_service_info");
        assertEquals("windows_service_info", metricFamily.getName());
        assertNotNull(metricFamily.getMetricList().get(0).getLabels());
        assertEquals(4, metricFamily.getMetricList().get(0).getLabels().size());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        assertEquals("display_name", metricFamily.getMetricList().get(0).getLabels().get(0).getName());
        assertEquals("\\Application Layer \nGateway Service", metricFamily.getMetricList().get(0).getLabels().get(0).getValue());

        assertEquals("name", metricFamily.getMetricList().get(0).getLabels().get(1).getName());
        assertEquals("alg\\", metricFamily.getMetricList().get(0).getLabels().get(1).getValue());

        assertEquals("process_id", metricFamily.getMetricList().get(0).getLabels().get(2).getName());
        assertEquals("0", metricFamily.getMetricList().get(0).getLabels().get(2).getValue());

        assertEquals("run_as", metricFamily.getMetricList().get(0).getLabels().get(3).getName());
        assertEquals("NT AUTHORITY\\LocalService", metricFamily.getMetricList().get(0).getLabels().get(3).getValue());
    }

    @Test
    void testParseMetricEscape2() throws Exception {
        // test  escape '\"'
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "windows_service_info{display_name=\"\\\"Application Layer \\\"Gateway Service\",name=\"alg\\\"\",process_id=\"0\",run_as=\"NT AUTHORITY\\\"LocalService\"} 1\n";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));

        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(1, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("windows_service_info");
        assertEquals("windows_service_info", metricFamily.getName());
        assertNotNull(metricFamily.getMetricList().get(0).getLabels());
        assertEquals(4, metricFamily.getMetricList().get(0).getLabels().size());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        assertEquals("display_name", metricFamily.getMetricList().get(0).getLabels().get(0).getName());
        assertEquals("\"Application Layer \"Gateway Service", metricFamily.getMetricList().get(0).getLabels().get(0).getValue());

        assertEquals("name", metricFamily.getMetricList().get(0).getLabels().get(1).getName());
        assertEquals("alg\"", metricFamily.getMetricList().get(0).getLabels().get(1).getValue());

        assertEquals("process_id", metricFamily.getMetricList().get(0).getLabels().get(2).getName());
        assertEquals("0", metricFamily.getMetricList().get(0).getLabels().get(2).getValue());

        assertEquals("run_as", metricFamily.getMetricList().get(0).getLabels().get(3).getName());
        assertEquals("NT AUTHORITY\"LocalService", metricFamily.getMetricList().get(0).getLabels().get(3).getValue());


    }

    @Test
    void testParseMetricEscape3() throws Exception {
        // test  escape '\n'
        String str = "# HELP go_gc_duration_seconds A summary of the pause duration of garbage collection cycles.\r\n"
                + "# TYPE go_gc_duration_seconds summary\n"
                + "windows_service_info{display_name=\"\nApplication Layer \nGateway Service\",name=\"alg\n\",process_id=\"0\",run_as=\"NT AUTHORITY\nLocalService\"} 1\n";
        InputStream inputStream = new ByteArrayInputStream(str.getBytes(StandardCharsets.UTF_8));

        Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream);

        assertNotNull(metricFamilyMap);
        assertEquals(1, metricFamilyMap.values().size());

        MetricFamily metricFamily = metricFamilyMap.get("windows_service_info");
        assertEquals("windows_service_info", metricFamily.getName());
        assertNotNull(metricFamily.getMetricList().get(0).getLabels());
        assertEquals(4, metricFamily.getMetricList().get(0).getLabels().size());
        assertEquals(1.0, metricFamily.getMetricList().get(0).getValue());

        assertEquals("display_name", metricFamily.getMetricList().get(0).getLabels().get(0).getName());
        assertEquals("\nApplication Layer \nGateway Service", metricFamily.getMetricList().get(0).getLabels().get(0).getValue());

        assertEquals("name", metricFamily.getMetricList().get(0).getLabels().get(1).getName());
        assertEquals("alg\n", metricFamily.getMetricList().get(0).getLabels().get(1).getValue());

        assertEquals("process_id", metricFamily.getMetricList().get(0).getLabels().get(2).getName());
        assertEquals("0", metricFamily.getMetricList().get(0).getLabels().get(2).getValue());

        assertEquals("run_as", metricFamily.getMetricList().get(0).getLabels().get(3).getName());
        assertEquals("NT AUTHORITY\nLocalService", metricFamily.getMetricList().get(0).getLabels().get(3).getValue());
    }

    @Test
    void testParseMetricsStopsBeforeSampleBeyondLimit() {
        final String metrics = "metric_a 1\nmetric_b 2\nmetric_c 3\nmetric_d 4\n";
        final ByteArrayInputStream inputStream =
                new ByteArrayInputStream(metrics.getBytes(StandardCharsets.UTF_8));

        assertThrows(OnlineParser.SampleLimitExceededException.class,
                () -> OnlineParser.parseMetrics(inputStream, 2));

        assertTrue(inputStream.available() > 0, "samples after the limit should remain unread");
    }

    @Test
    void testParseMetricsAllowsExactlyTheSampleLimit() throws Exception {
        final String metrics = "metric_a 1\nmetric_b 2\n";
        final InputStream inputStream = new ByteArrayInputStream(metrics.getBytes(StandardCharsets.UTF_8));

        final Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(inputStream, 2);

        assertNotNull(metricFamilyMap);
        assertEquals(2, metricFamilyMap.size());
    }

    @Test
    void testParseMetricsAcceptsTabAsTokenSeparator() throws Exception {
        final String metrics = "up\t1\n"
                + "http_requests_total{method=\"get\"}\t2\n"
                + "with_ts \t3\t1700000000000\t\n"
                + "labels_tab{a\t=\t\"x\",\tb=\"y\"} 4\n";

        final Map<String, MetricFamily> metricFamilyMap = parse(metrics);

        assertNotNull(metricFamilyMap);
        assertEquals(1.0, metricFamilyMap.get("up").getMetricList().get(0).getValue());
        assertEquals(2.0, metricFamilyMap.get("http_requests_total").getMetricList().get(0).getValue());
        assertEquals(3.0, metricFamilyMap.get("with_ts").getMetricList().get(0).getValue());
        MetricFamily.Metric labelsTab = metricFamilyMap.get("labels_tab").getMetricList().get(0);
        assertEquals(4.0, labelsTab.getValue());
        assertEquals("a", labelsTab.getLabels().get(0).getName());
        assertEquals("x", labelsTab.getLabels().get(0).getValue());
        assertEquals("b", labelsTab.getLabels().get(1).getName());
    }

    @Test
    void testParseMetricsPreservesLabelValueEscapes() throws Exception {
        final String metrics = "up{newline=\"first\\nsecond\",path=\"C:\\\\data\",quote=\"say \\\"hi\\\"\",unknown=\"\\t\\d\"}\t1\n";

        final Map<String, MetricFamily> metricFamilyMap = parse(metrics);

        assertNotNull(metricFamilyMap);
        MetricFamily.Metric metric = metricFamilyMap.get("up").getMetricList().get(0);
        assertEquals(1.0, metric.getValue());
        assertEquals("first\nsecond", metric.getLabels().get(0).getValue());
        assertEquals("C:\\data", metric.getLabels().get(1).getValue());
        assertEquals("say \"hi\"", metric.getLabels().get(2).getValue());
        assertEquals("\\t\\d", metric.getLabels().get(3).getValue());
    }

    @Test
    void testParseMetricsIgnoresBackslashesInCommentLines() throws Exception {
        final String metrics = "# HELP regex_total Matches \\d+ digits.\n"
                + "# TYPE regex_total counter\n"
                + "# a plain comment with a path C:\\data\\dir and a trailing backslash \\\n"
                + "# HELP multiline_total first line\\nsecond line\n"
                + "regex_total 1\n"
                + "multiline_total 2\n";

        final Map<String, MetricFamily> metricFamilyMap = parse(metrics);

        assertNotNull(metricFamilyMap);
        assertEquals(Set.of("regex_total", "multiline_total"), metricFamilyMap.keySet());
        assertEquals(1.0, metricFamilyMap.get("regex_total").getMetricList().get(0).getValue());
        assertEquals(2.0, metricFamilyMap.get("multiline_total").getMetricList().get(0).getValue());
    }

    @Test
    void testParseMetricsByNameSkipsOtherLinesWithoutEscapeValidation() throws Exception {
        final String metrics = "# HELP up Target is up\\nor not\n"
                + "other{path=\"C:\\data\"} 1\n"
                + "up\t1\n";

        final Map<String, MetricFamily> metricFamilyMap = OnlineParser.parseMetrics(
                new ByteArrayInputStream(metrics.getBytes(StandardCharsets.UTF_8)), "up");

        assertNotNull(metricFamilyMap);
        assertEquals(Set.of("up"), metricFamilyMap.keySet());
        assertEquals(1.0, metricFamilyMap.get("up").getMetricList().get(0).getValue());
    }

    @Test
    void keepsSamplesAfterEmptyLines() throws Exception {
        var metrics = parse("\nfirst 1\n\nsecond 2\r\n\r\nthird 3\n");
        assertEquals(Set.of("first", "second", "third"), metrics.keySet());
    }

    @Test
    void keepsFilteredSampleAfterEmptyLine() throws Exception {
        String input = "other 1\n\nup 2\n";
        var metrics = OnlineParser.parseMetrics(new ByteArrayInputStream(input.getBytes(StandardCharsets.UTF_8)), "up");
        assertEquals(Set.of("up"), metrics.keySet());
    }

    @Test
    void countsSamplesAcrossBlankLines() {
        String input = "first 1\n\nsecond 2\n";
        assertThrows(OnlineParser.SampleLimitExceededException.class,
                () -> OnlineParser.parseMetrics(new ByteArrayInputStream(input.getBytes(StandardCharsets.UTF_8)), 1));
    }

    @Test
    void ignoresTrailingWhitespaceWithAndWithoutTimestamps() throws Exception {
        var metrics = parse("up 1 \t\nup 2 12345 \t\r\nup 3  ");
        assertEquals(3, metrics.get("up").getMetricList().size());
        assertEquals(3.0, metrics.get("up").getMetricList().get(2).getValue());
    }

    @Test
    void ignoresIndentedCommentsAndWhitespaceOnlyLinesAtSampleLimit() throws Exception {
        String input = " \t# comment\n\t \r\nup 1\n  # trailing comment\n\t\n";
        var metrics = OnlineParser.parseMetrics(new ByteArrayInputStream(input.getBytes(StandardCharsets.UTF_8)), 1);
        assertEquals(Set.of("up"), metrics.keySet());
    }

    @Test
    void ignoresIndentationAndTrailingSpacesWhenFiltering() throws Exception {
        String input = "  other 1\n\t up{label=\" a b \"} 2  \nup 3\n";
        var metrics = OnlineParser.parseMetrics(new ByteArrayInputStream(input.getBytes(StandardCharsets.UTF_8)), "up");
        assertEquals(2, metrics.get("up").getMetricList().size());
        assertEquals(" a b ", metrics.get("up").getMetricList().get(0).getLabels().get(0).getValue());
    }

    private static Map<String, MetricFamily> parse(String metrics) throws Exception {
        return OnlineParser.parseMetrics(new ByteArrayInputStream(metrics.getBytes(StandardCharsets.UTF_8)));
    }
}
