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

package org.apache.hertzbeat.manager.script;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.collector.collect.common.ssh.CommonSshBlacklist;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledOnOs;
import org.junit.jupiter.api.condition.OS;
import org.junit.jupiter.api.io.TempDir;
import org.yaml.snakeyaml.Yaml;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * CPU and disk counters must reflect the latest sampling interval on local and SSH collectors.
 */
class LinuxHostTemplateTest {

    private static final List<String> SSH_APPS = List.of("linux", "ubuntu", "centos", "debian", "almalinux",
            "rockylinux", "redhat", "coreos", "euleros", "opensuse");

    @Test
    @EnabledOnOs(OS.LINUX)
    void reportsInterruptsContextSwitchesAndIdleFromTheSameInterval() throws Exception {
        String command = command("linux_script", "cpu");
        String sample = command.substring(command.indexOf("vmstat"));
        for (String app : SSH_APPS) {
            assertTrue(command(app, "cpu").endsWith(sample), app);
        }
        assertFalse(CommonSshBlacklist.isCommandBlacklisted(sample));
        String fixture = """
                vmstat() {
                  echo 'procs memory swap io system cpu'
                  echo 'r b swpd free buff cache si so bi bo in cs us sy id wa st'
                  echo '0 0 0 0 0 0 0 0 0 0 1290 7 0 0 92 8 0'
                  if [ "$2" = "2" ]; then
                    echo '0 0 0 0 0 0 0 0 0 0 8419 7362 8 2 84 6 0'
                  fi
                }
                """;
        assertEquals(List.of("8419", "7362", "84"), output(new ProcessBuilder("/bin/sh", "-c", fixture + sample)));
    }

    @Test
    void localAndSshTemplatesShareTheSameDiskMeasurement() throws Exception {
        String local = command("linux_script", "disk");
        assertFalse(CommonSshBlacklist.isCommandBlacklisted(local));
        for (String app : SSH_APPS) {
            assertEquals(local, command(app, "disk"), app);
        }
    }

    @Test
    @EnabledOnOs(OS.LINUX)
    void convertsCompletedWritesToIopsAndOmitsInvalidRates(@TempDir Path directory) throws Exception {
        assertEquals(List.of("2", "3", "91", "72", "25.00"), collect(directory, "150"));
        assertEquals(List.of("2", "3", "91", "72", "0.00"), collect(directory, "100"));
        assertEquals(List.of("2", "3", "91", "72"), collect(directory, "3"));
        assertEquals(List.of("2", "3", "91", "72"), collect(directory, ""));
    }

    private String command(String app, String group) throws Exception {
        try (InputStream stream = getClass().getResourceAsStream("/define/app-" + app + ".yml")) {
            assertNotNull(stream);
            Job job = new Yaml().loadAs(stream, Job.class);
            Metrics metrics = job.getMetrics().stream().filter(metric -> group.equals(metric.getName())).findFirst().orElseThrow();
            if ("disk".equals(group)) {
                assertEquals(List.of("disk_num", "partition_num", "block_write", "block_read", "write_rate"),
                        metrics.getFields().stream().map(field -> field.getField()).toList());
                assertEquals("iops", metrics.getFields().getLast().getUnit());
            }
            String script = "script".equals(metrics.getProtocol()) ? metrics.getScript().getScriptCommand() : metrics.getSsh().getScript();
            return script.strip();
        }
    }

    private List<String> collect(Path directory, String finalWrites) throws Exception {
        String fixture = """
                echo '10.00 0' > uptime
                vmstat() {
                  if [ "$1" = "-D" ]; then
                    echo '2 disks'
                    echo '3 partitions'
                    if grep -q '^10' uptime; then echo '100 writes'
                    elif [ -n "$FINAL_WRITES" ]; then echo "$FINAL_WRITES total writes"; fi
                    echo '900 merged writes'
                  else
                    echo 'procs memory swap io system cpu'
                    echo 'r b swpd free buff cache si so bi bo in cs us sy id wa st'
                    echo '0 0 0 0 0 0 0 0 72 91 0 0 0 0 93 7 0'
                    echo '0 0 0 0 0 0 0 0 72 91 0 0 0 0 93 7 0'
                    echo '12.00 0' > uptime
                  fi
                }
                """;
        ProcessBuilder command = new ProcessBuilder("/bin/sh", "-c",
                fixture + command("linux_script", "disk").replace("/proc/uptime", "uptime")).directory(directory.toFile());
        command.environment().put("FINAL_WRITES", finalWrites);
        return output(command);
    }

    private List<String> output(ProcessBuilder command) throws Exception {
        Process process = command.start();
        try {
            assertTrue(process.waitFor(5, TimeUnit.SECONDS));
            assertEquals(0, process.exitValue(), () -> process.errorReader(StandardCharsets.UTF_8).lines().toList().toString());
            return process.inputReader(StandardCharsets.UTF_8).lines().toList();
        } finally {
            process.destroyForcibly();
        }
    }
}
