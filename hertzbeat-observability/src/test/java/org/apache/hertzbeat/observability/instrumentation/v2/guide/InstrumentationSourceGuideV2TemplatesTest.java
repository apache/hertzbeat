/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package org.apache.hertzbeat.observability.instrumentation.v2.guide;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ServiceIdentity;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.HybridSetup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Launch;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.Setup;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationV2RequestException;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.dataformat.yaml.YAMLMapper;

class InstrumentationSourceGuideV2TemplatesTest {

    private final InstrumentationSourceGuideV2Registry registry =
            InstrumentationSourceGuideV2Registry.official();
    private final GuideContext context = new GuideContext(
            "https://otel.example.test/api/otlp",
            "http/protobuf",
            new ServiceIdentity("checkout-api", "commerce", "prod", null, null),
            Authentication.BEARER_TOKEN);

    @Test
    void logstashKeepsJvmConfigurationAndCredentialsSeparateFromTheCollector() {
        var blocks = render("logstash", context);
        String yaml = block(blocks, "configure_source").content();
        assertTrue(yaml.contains("tcp_log/logstash"));
        assertFalse(yaml.contains("output {"));
        assertTrue(yaml.contains("Bearer ${env:HERTZBEAT_TOKEN}"));
        assertEquals("instrumentation.location.otel_collector", block(blocks, "configure_environment").executionLocationKey());
        String pipeline = block(blocks, "configure_logstash").content();
        assertTrue(pipeline.contains("stdin {}"));
        assertFalse(pipeline.contains("HERTZBEAT_TOKEN"));
        assertTrue(block(blocks, "start_logstash").content().contains("bin/logstash -f logstash.conf"));
        assertTrue(block(blocks, "start_collector").content().contains("otelcol-contrib --config otel-logstash.yaml"));
    }

    @Test
    void installTheVerifiedContribDistributionBeforeStartingAnyStandaloneOrLogRelayPipeline() {
        for (String id : List.of("opentelemetry_collector", "logstash", "fluent_bit", "fluentd", "syslog")) {
            var steps = render(id, context);
            var install = block(steps, "install_contrib");
            String program = install.content();
            assertEquals(BlockType.DOWNLOAD, install.type());
            assertTrue(steps.indexOf(install) < steps.indexOf(block(steps, "configure_environment")));
            assertEquals("instrumentation.location.otel_collector", install.executionLocationKey());
            assertTrue(program.contains("otelcol-contrib_0.167.0_linux_arm64.tar.gz"));
            assertTrue(program.contains("2d5c09d39b8bfb3d5d86c6d5646388ffbd59c08262129e1efa0e24a969ee14ad"));
            assertTrue(program.contains("Linux-aarch64"));
            assertTrue(program.contains("Linux-x86_64"));
            assertTrue(program.contains("otelcol-contrib_0.167.0_linux_amd64.tar.gz"));
            assertTrue(program.contains("d18d46290e760f6bdd3bed1a5d867e3431609532f429976d70082f37418872b8"));
            assertTrue(program.indexOf("sha256sum -c -") < program.indexOf("tar -xzOf"));
            assertFalse(program.contains("HERTZBEAT_TOKEN"));
            assertTrue(block(steps, "start_collector").content().startsWith(
                    "./.hertzbeat-contrib/otelcol-contrib --config "));
        }
    }

    @Test
    void vectorInstallsVerifiedBinaryAndKeepsFileCheckpointsAcrossRestarts() {
        var blocks = render("vector", context);
        String install = block(blocks, "install_vector").content();
        assertTrue(install.contains("vector-0.64.0-aarch64-unknown-linux-gnu.tar.gz"));
        assertTrue(install.contains("608693a8282198e7949cda0b3ac4ed0a81442dfc38e0271e71f384f10351d2e2"));
        assertTrue(install.contains("vector-0.64.0-x86_64-unknown-linux-gnu.tar.gz"));
        assertTrue(install.contains("d84f6c3bf3faa3e07ab9af4149ebf68428ec062d197851078070a87d3895615b"));
        assertTrue(install.contains("Linux-aarch64"));
        assertTrue(install.contains("Linux-x86_64"));
        assertTrue(install.contains("sha256sum -c"));
        assertTrue(install.contains("test -x /usr/bin/python3"));
        assertFalse(install.contains("sudo"));
        String config = block(blocks, "configure_source").content();
        assertFalse(config.contains("<vector-source-id>"));
        assertTrue(config.contains("data_dir: ./.hertzbeat-vector/state"));
        assertTrue(config.contains("type: file"));
        assertTrue(config.contains("read_from: beginning"));
        assertTrue(config.contains("hertzbeat-sample.log"));
        assertTrue(config.contains("acknowledgements:"));
        assertTrue(config.contains("SECRET[hertzbeat.token]"));
        assertTrue(config.contains("os.environ[\"HERTZBEAT_TOKEN\"]"));
        assertFalse(config.contains("${HERTZBEAT_TOKEN"));
        assertFalse(block(blocks, "start_vector").content().contains("allow-env-var-interpolation"));
        assertFalse(block(blocks, "configure_source").content().contains("Bearer $"));
        assertTrue(block(blocks, "configure_source").placeholders().isEmpty());
        assertTrue(block(blocks, "start_vector").content().contains("vector --config vector.yaml"));
    }

    @Test
    void limitsNginxToAccessLogAndRequiresApprovedSourceNames() {
        var blocks = render("nginx", context);
        String source = block(blocks, "configure_source").content();
        assertTrue(source.contains("/var/log/nginx/access.log"));
        assertTrue(source.contains("path-profile: nginx-access"));
        assertFalse(source.contains("*.log"));
        assertFalse(source.contains("error.log"));
        assertTrue(block(blocks, "configure_environment").content()
                .contains("HERTZBEAT_OTEL_HOST_METRICS_ENABLED=false"));
    }

    @Test
    void sendsFluentBitForwardEntriesWithoutTheMetadataTupleAndKeepsTimestampPrecision() {
        String sender = block(render("fluent_bit", context), "configure_sender").content();
        assertTrue(sender.contains("retain_metadata_in_forward_mode: false"));
        assertFalse(sender.contains("time_as_integer: true"));
    }

    @Test
    void forwardsOnlyLogsViaLocalContribAndKeepsTheTokenOutOfSenderConfigs() {
        for (String id : List.of("fluent_bit", "fluentd", "syslog")) {
            var blocks = render(id, context);
            boolean syslog = "syslog".equals(id);
            String relay = block(blocks, "configure_source").content();
            String sender = block(blocks, "syslog".equals(id) ? "send_syslog" : "configure_sender").content();
            String port = syslog ? "15514" : "24224";
            assertTrue(relay.contains("127.0.0.1:" + port));
            assertTrue(relay.contains(syslog ? "protocol: rfc5424" : "fluent_forward"));
            assertFalse(relay.contains("0.0.0.0"));
            assertTrue(relay.contains("logs/" + id));
            assertTrue(sender.contains("127.0.0.1") && sender.contains(port));
            assertFalse(sender.contains("TOKEN") || sender.contains("otel.example.test"));
            assertTrue(relay.contains("service.namespace") && relay.contains("commerce"));
            assertTrue(block(blocks, "configure_environment").content().contains("${HERTZBEAT_TOKEN}"));
        }
    }

    private static GuideBlock block(List<GuideBlock> blocks, String id) {
        return blocks.stream().filter(block -> id.equals(block.id())).findFirst().orElseThrow();
    }

    @Test
    void rejectsHttpOnlyTemplatesWhenThereIsNoHttpReceiver() {
        GuideContext grpc = new GuideContext("https://otel.example.test:4317", "grpc",
                context.service(), Authentication.BEARER_TOKEN);
        for (String id : List.of("hertzbeat_hybrid_collector", "vector", "hertzbeat_host_metrics",
                "hertzbeat_file_logs", "hertzbeat_prometheus")) {
            var failure = assertThrows(InstrumentationV2RequestException.class, () -> render(id, grpc), id);
            assertEquals(InstrumentationV2RequestException.ErrorCode.INTAKE_PROFILE_UNAVAILABLE, failure.errorCode());
        }
    }

    @Test
    void usesTheSameGrpcExporterForConfigurationAndPipelineWithoutChangingAuthentication() {
        GuideContext secure = new GuideContext("https://otel.example.test:4317", "grpc",
                context.service(), Authentication.BEARER_TOKEN);
        GuideContext local = new GuideContext("http://127.0.0.1:4317", "grpc",
                context.service(), Authentication.NONE);
        for (String id : List.of("opentelemetry_collector", "logstash")) {
            String tls = content(render(id, secure));
            assertTrue(tls.contains("  otlp_grpc/hertzbeat:\n    endpoint: otel.example.test:4317\n"), id);
            assertTrue(tls.contains("otlp_grpc/hertzbeat]"), id);
            assertFalse(tls.contains("otlp_http/"), id);
            assertFalse(tls.contains("insecure: true"), id);
            assertTrue(tls.contains("Authorization: \"Bearer ${env:HERTZBEAT_TOKEN}\""), id);
            String plaintext = content(render(id, local));
            assertTrue(plaintext.contains("endpoint: 127.0.0.1:4317\n    tls:\n      insecure: true"), id);
            assertFalse(plaintext.contains("Authorization"), id);
            assertFalse(plaintext.contains("HERTZBEAT_TOKEN"), id);
        }
    }

    @Test
    void ipv6GrpcAuthoritiesSurviveCollectorYamlParsing() {
        var yaml = new YAMLMapper();
        var local = new GuideContext("http://[::1]:4317", "grpc", context.service(), Authentication.NONE);
        for (String id : List.of("opentelemetry_collector", "logstash", "fluent_bit", "fluentd", "syslog")) {
            String config = block(render(id, local), "configure_source").content();
            var exporter = yaml.readTree(config).path("exporters").path("otlp_grpc/hertzbeat");
            assertEquals("[::1]:4317", exporter.path("endpoint").asString(), id);
            assertTrue(exporter.path("tls").path("insecure").asBoolean(), id);
            assertFalse(exporter.has("headers"), id);
        }
        var merge = new Setup(null, null, null, new Launch("merge", null, null, null), null);
        var tls = new GuideContext("https://[2001:db8::7]", "grpc", context.service(),
                Authentication.BEARER_TOKEN, null, merge, true);
        String fragment = block(render("opentelemetry_collector", tls), "merge_source").content();
        var exporter = yaml.readTree(fragment).path("exporters").path("otlp_grpc/hertzbeat");
        assertEquals("[2001:db8::7]:443", exporter.path("endpoint").asString());
        assertFalse(exporter.has("tls"));
        assertEquals("Bearer ${env:HERTZBEAT_TOKEN}", exporter.path("headers").path("Authorization").asString());
    }

    @Test
    void rendersHybridCollectorEnvironmentWithoutSecretMaterial() {
        List<GuideBlock> blocks = render("hertzbeat_hybrid_collector", context);
        String content = content(blocks);

        assertTrue(content.contains("HERTZBEAT_OTEL_RUNTIME_ENABLED=true"));
        assertTrue(content.contains("HERTZBEAT_OTLP_HTTP_ENDPOINT='https://otel.example.test/api/otlp'"));
        assertTrue(content.contains("HERTZBEAT_OTLP_TOKEN=${HERTZBEAT_TOKEN}"));
        assertTrue(content.contains("HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT=127.0.0.1:4317"));
        assertTrue(content.contains("HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT=127.0.0.1:4318"));
        assertDetectionResourceContext(content);
        assertCommonSteps(blocks);
    }

    @Test
    void freshCollectorResetsAddressesFromAnEarlierShell(@TempDir Path directory) throws Exception {
        var guide = render("hertzbeat_hybrid_collector", context);
        var exports = block(guide, "configure_environment").content();
        Files.writeString(directory.resolve("otel.env"), exports);
        var shell = new ProcessBuilder("bash", "-eu", "-c",
                ". ./otel.env && printf '%s' \"$MANAGER_HOST${MANAGER_IP:-}/${COLLECTOR_IP-unset}\"")
                .directory(directory.toFile());
        shell.environment().put("MANAGER_IP", "192.0.2.99");
        shell.environment().put("COLLECTOR_IP", "192.0.2.31");
        shell.environment().put("HERTZBEAT_TOKEN", "test-only");
        var process = shell.start();
        assertEquals(0, process.waitFor());
        assertEquals("manager.internal/unset", process.inputReader().readLine());
    }

    @Test
    void checksBlankMergeScopeAgainstTheLoadedCollectorWithoutRequiringAnInstance(@TempDir Path directory) throws Exception {
        var file = new HybridSetup(null, null, null, null, null, null, null, "/var/log/orders/active.log", "orders", null);
        var setup = new Setup(null, null, file, new Launch("merge", null, null, null), null);
        var service = new ServiceIdentity("orders", null, null);
        var guide = new GuideContext(context.endpoint(), context.protocol(), service, context.authentication(), null, setup, true);
        String environment = block(registry.render("hertzbeat_file_logs", guide), "configure_environment").content();
        Files.writeString(directory.resolve("otel.env"), environment);
        for (String key : List.of("service.namespace", "deployment.environment.name")) {
            String loaded = "service.name=previous," + key + "=canary,region=west";
            var result = loadMerge(directory, loaded);
            assertEquals(1, result.waitFor(), key);
            String error = result.inputReader().readLine();
            assertTrue(error.contains("FAIL: shared OTEL_RESOURCE_ATTRIBUTES " + key), error);
            assertTrue(error.contains("Edit"), error);
            assertFalse(error.contains("canary"), error);
        }
        for (String loaded : List.of("service.name=previous,service.instance.id=node",
                "service.namespace=,region=west,deployment.environment.name=",
                "other.service.namespace=test,deployment.environment.name.extra=test")) {
            var result = loadMerge(directory, loaded);
            assertEquals(0, result.waitFor(), loaded);
            assertEquals(loaded, result.inputReader().readLine());
        }
    }

    private Process loadMerge(Path directory, String attributes) throws Exception {
        var shell = new ProcessBuilder("bash", "-c", ". ./otel.env && printf '%s' \"$OTEL_RESOURCE_ATTRIBUTES\"")
                .directory(directory.toFile()).redirectErrorStream(true);
        shell.environment().clear();
        shell.environment().put("OTEL_RESOURCE_ATTRIBUTES", attributes);
        return shell.start();
    }

    @Test
    void onlyHostMetricsRecipeStartsLocalHostCollection() {
        for (String id : List.of("hertzbeat_hybrid_collector", "hertzbeat_host_metrics",
                "hertzbeat_prometheus", "hertzbeat_file_logs")) {
            String config = content(render(id, context));
            boolean host = id.equals("hertzbeat_host_metrics");
            assertTrue(config.contains("HERTZBEAT_OTEL_HOST_METRICS_ENABLED=" + host), id);
            assertFalse(config.contains("HERTZBEAT_OTEL_HOST_METRICS_ENABLED=" + !host), id);
            assertTrue(config.contains("host-metrics-enabled: ${HERTZBEAT_OTEL_HOST_METRICS_ENABLED}"), id);
        }
    }

    @Test
    void rendersHonestCollectorLogstashAndVectorPipelines() {
        String otel = content(render("opentelemetry_collector", context));
        assertTrue(otel.contains("otlp_http/hertzbeat"));
        assertTrue(otel.contains("HERTZBEAT_TOKEN=${HERTZBEAT_TOKEN}"));
        assertTrue(otel.contains("Authorization: \"Bearer ${env:HERTZBEAT_TOKEN}\""));
        assertFalse(otel.contains("resource/hertzbeat_context"));
        assertFalse(otel.contains("action: upsert"));
        assertFalse(otel.contains("key: service.name"));
        assertFalse(registry.supports("existing_otlp"));
        assertEquals(InstrumentationV2RequestException.ErrorCode.SELECTION_INVALID,
                assertThrows(InstrumentationV2RequestException.class, () -> render("existing_otlp", context)).errorCode());
        assertTrue(otel.contains("exporters: [otlp_http/hertzbeat]"));
        assertTrue(otel.contains("receivers: [otlp]"));
        assertTrue(otel.contains("otelcol-contrib --config collector.yaml"));
        assertFalse(otel.contains("<existing-exporters>"));

        String logstash = content(render("logstash", context));
        assertTrue(logstash.contains("tcp_log/logstash"));
        assertTrue(logstash.contains("listen_address: 127.0.0.1:2256"));
        assertTrue(logstash.contains("codec => json_lines"));
        assertTrue(logstash.contains("host => \"127.0.0.1\""));
        assertTrue(logstash.contains("port => 2256"));
        assertTrue(logstash.contains("transform/logstash_context"));
        assertTrue(logstash.contains("service.name"));
        assertTrue(logstash.contains("checkout-api"));
        assertTrue(logstash.contains("service.namespace"));
        assertTrue(logstash.contains("commerce"));
        assertTrue(logstash.contains("deployment.environment.name"));
        assertTrue(logstash.contains("prod"));
        assertFalse(logstash.contains("batch:"));
        assertFalse(logstash.contains("logstash_otlp"));

        String vector = content(render("vector", context));
        assertTrue(vector.contains("type: opentelemetry"));
        assertTrue(vector.contains("protocol:"));
        assertTrue(vector.contains("protocol: http"));
        assertTrue(vector.contains("method: post"));
        assertTrue(vector.contains("codec: otlp"));
        assertTrue(vector.contains("resourceLogs"));
        assertTrue(vector.contains("type: remap"));
        assertTrue(vector.contains("service.name"));
        assertTrue(vector.contains("checkout-api"));
        assertTrue(vector.contains("${HERTZBEAT_TOKEN}"));
    }

    @Test
    void setsTheVectorLogTimeFromTheEventBeforeReplacingItsBody() {
        String vector = content(render("vector", context));
        int eventTime = vector.indexOf("event_time = ");
        int record = vector.indexOf("\"logRecords\"");
        int timestamp = vector.indexOf("\"timeUnixNano\": to_unix_timestamp!(event_time, unit: \"nanoseconds\")");
        assertTrue(eventTime >= 0 && eventTime < vector.indexOf(". = {\"resourceLogs\""));
        assertTrue(record > eventTime && timestamp > record && timestamp < vector.indexOf("\"body\""));
    }

    @Test
    void mapsInstanceAndRouteToTheFieldsUsedForLogDetection() {
        GuideContext scoped = new GuideContext(context.endpoint(), context.protocol(),
                new ServiceIdentity("checkout", "shop", "test", "worker-1", "/orders/{id}"), Authentication.NONE);
        String logstash = content(render("logstash", scoped));
        assertTrue(logstash.contains("set(attributes[\"service.instance.id\"], \"worker-1\")"));
        assertTrue(logstash.contains("context: log\n"));
        assertTrue(logstash.contains("set(attributes[\"http.route\"], \"/orders/{id}\")"));
        String vector = content(render("vector", scoped));
        assertTrue(vector.contains("\"service.instance.id\""));
        assertTrue(vector.contains("\"stringValue\":\"worker-1\""));
        assertTrue(vector.indexOf("\"http.route\"") > vector.indexOf("\"logRecords\""));
        assertTrue(vector.contains("\"stringValue\":\"/orders/{id}\""));
        for (String id : List.of("vector", "logstash", "fluent_bit", "fluentd", "syslog")) {
            String base = content(render(id, context));
            assertFalse(base.contains("http.route"));
            assertFalse(base.contains("service.instance.id"));
        }
    }

    @Test
    void encodesOnlyOperatorSuppliedValuesAndPreservesIncomingCollectorResources() {
        GuideContext scoped = new GuideContext(context.endpoint(), context.protocol(),
                new ServiceIdentity("checkout", null, null, "edge, 1=vip+#$", null), Authentication.BEARER_TOKEN);
        for (String id : List.of("hertzbeat_hybrid_collector", "hertzbeat_host_metrics",
                "hertzbeat_prometheus", "hertzbeat_file_logs")) {
            String output = content(render(id, scoped));
            assertTrue(output.contains("service.instance.id=edge%2C%201%3Dvip%2B%23%24"), id);
        }
        assertFalse(content(render("opentelemetry_collector", scoped)).contains("service.instance.id"));
    }

    @Test
    void keepsOperatorTextLiteralWhenItLooksLikeCollectorInterpolation() {
        GuideContext scoped = new GuideContext(context.endpoint(), context.protocol(),
                new ServiceIdentity("checkout", null, null, "edge: '${env:NAME}'", "/${env:ROUTE}"), Authentication.NONE);
        String logstash = content(render("logstash", scoped));
        assertTrue(logstash.contains("edge: ''$${env:NAME}''"));
        assertTrue(logstash.contains("/$${env:ROUTE}"));
        String vector = content(render("vector", scoped));
        assertTrue(vector.contains("$${env:NAME}"));
        assertTrue(vector.contains("/$${env:ROUTE}"));
    }

    @Test
    void reportsInvalidManagedSourceNamesBeforeTheCollectorRejectsItsConfiguration() {
        for (String id : List.of("hertzbeat_prometheus", "hertzbeat_file_logs")) {
            for (String name : List.of("shop/cart", "a".repeat(65))) {
                var invalid = new GuideContext(context.endpoint(), context.protocol(),
                        new ServiceIdentity(name, null, null), Authentication.NONE);
                var failure = assertThrows(InstrumentationV2RequestException.class, () -> render(id, invalid));
                assertEquals(InstrumentationV2RequestException.ErrorCode.CONTEXT_INVALID, failure.errorCode());
            }
            String valid = "a".repeat(64);
            var accepted = new GuideContext(context.endpoint(), context.protocol(),
                    new ServiceIdentity(valid, null, null), Authentication.NONE);
            assertTrue(content(render(id, accepted)).contains("name: \"" + valid + "\""));
        }
    }

    @Test
    void rendersExistingManagedSourceConfigurationNames() {
        String hostMetrics = content(render("hertzbeat_host_metrics", context));
        assertTrue(hostMetrics.contains("HERTZBEAT_OTEL_HOST_METRICS_ENABLED=true"));
        assertTrue(hostMetrics.contains("HERTZBEAT_OTEL_HOST_METRICS_INTERVAL=15s"));
        assertDetectionResourceContext(hostMetrics);

        String prometheus = content(render("hertzbeat_prometheus", context));
        assertTrue(prometheus.contains("collector:"));
        assertTrue(prometheus.contains("otel-runtime:"));
        assertTrue(prometheus.contains("prometheus-targets:"));
        assertTrue(prometheus.contains("- name: \"checkout-api\""));
        assertFalse(prometheus.contains("<safe-target-name>"));
        assertTrue(prometheus.contains("endpoint: 'http://payments.internal:9090/metrics'"));
        assertDetectionResourceContext(prometheus);

        String fileLogs = content(render("hertzbeat_file_logs", context));
        assertTrue(fileLogs.contains("file-log-allow-roots:"));
        assertTrue(fileLogs.contains("file-log-profiles:"));
        assertTrue(fileLogs.contains("file-log-sources:"));
        assertTrue(fileLogs.contains("- name: \"checkout-api\""));
        assertFalse(fileLogs.contains("<safe-source-name>"));
        assertTrue(fileLogs.contains("path-profile: 'orders'"));
        assertDetectionResourceContext(fileLogs);
        String configuredPattern = fileLogs.lines()
                .dropWhile(line -> !line.trim().equals("'orders':"))
                .skip(1)
                .map(String::trim)
                .filter(line -> line.startsWith("- "))
                .map(line -> line.substring(2))
                .findFirst()
                .orElseThrow();
        assertTrue(Path.of(configuredPattern).isAbsolute());
        assertEquals("/var/log/payments/*.log", configuredPattern);
        assertTrue(prometheus.contains("interval: 15s"));
        assertTrue(prometheus.contains("timeout: 4s"));
        assertTrue(prometheus.contains("export IDENTITY=edge-one"));
        assertTrue(prometheus.contains("export MANAGER_HOST=manager.internal"));
        assertTrue(prometheus.contains("export MANAGER_PORT=1158"));
        assertTrue(prometheus.contains("SPRING_CONFIG_ADDITIONAL_LOCATION="));

        for (String recipeId : List.of(
                "hertzbeat_hybrid_collector",
                "opentelemetry_collector",
                "logstash",
                "fluent_bit",
                "fluentd",
                "syslog",
                "nginx",
                "vector",
                "hertzbeat_host_metrics",
                "hertzbeat_prometheus",
                "hertzbeat_file_logs")) {
            List<GuideBlock> blocks = render(recipeId, context);
            assertCommonSteps(blocks);
            assertTrue(blocks.stream()
                    .filter(block -> block.content() != null && block.content().contains("${HERTZBEAT_TOKEN}"))
                    .allMatch(block -> block.placeholders().equals(List.of("authorizationToken"))));
        }
    }

    @Test
    void omitsOptionalResourceAttributesForSingleApplicationTemplates() {
        GuideContext standalone = new GuideContext(
                "https://otel.example.test/api/otlp",
                "http/protobuf",
                new ServiceIdentity("standalone-api", null, null, null, null),
                Authentication.NONE);
        List<String> recipes = List.of(
                "hertzbeat_hybrid_collector",
                "opentelemetry_collector",
                "logstash",
                "fluent_bit",
                "fluentd",
                "syslog",
                "nginx",
                "vector",
                "hertzbeat_host_metrics",
                "hertzbeat_prometheus",
                "hertzbeat_file_logs");

        for (String recipeId : recipes) {
            String rendered = content(render(recipeId, standalone));
            assertFalse(rendered.contains("service.namespace"));
            assertFalse(rendered.contains("deployment.environment.name"));
            assertFalse(rendered.contains("null"));
            assertFalse(rendered.contains("=\"\""));
            assertFalse(rendered.contains("\"stringValue\":\"\""));
            assertFalse(rendered.contains("=,"));
        }

        for (String recipeId : List.of(
                "hertzbeat_hybrid_collector",
                "logstash",
                "fluent_bit",
                "fluentd",
                "syslog",
                "nginx",
                "vector",
                "hertzbeat_host_metrics",
                "hertzbeat_prometheus",
                "hertzbeat_file_logs")) {
            assertTrue(content(render(recipeId, standalone)).contains("standalone-api"));
        }

        for (String recipeId : List.of(
                "hertzbeat_hybrid_collector",
                "hertzbeat_host_metrics",
                "hertzbeat_prometheus",
                "hertzbeat_file_logs")) {
            String environment = render(recipeId, standalone).stream()
                    .filter(block -> block.type() == BlockType.ENVIRONMENT)
                    .map(GuideBlock::content)
                    .collect(java.util.stream.Collectors.joining("\n"));
            assertTrue(environment.lines()
                    .anyMatch(line -> line.equals("export OTEL_RESOURCE_ATTRIBUTES=service.name=standalone-api")));
        }

        assertTrue(content(render("logstash", standalone))
                .contains("set(attributes[\"service.name\"], \"standalone-api\")"));
        assertTrue(content(render("vector", standalone))
                .contains("\"stringValue\":\"standalone-api\""));
    }

    private List<GuideBlock> render(String id, GuideContext guide) {
        if (!id.startsWith("hertzbeat_") && !"nginx".equals(id)) {
            return registry.render(id, guide);
        }
        boolean file = id.equals("hertzbeat_file_logs");
        boolean scrape = id.equals("hertzbeat_prometheus");
        HybridSetup hybrid = new HybridSetup("edge-one", "manager.internal", 1158, null,
                scrape || id.equals("hertzbeat_host_metrics") ? 15 : null,
                scrape ? "http://payments.internal:9090/metrics" : null, scrape ? 4 : null,
                file ? "/var/log/payments/*.log" : null, file ? "orders" : null, null);
        return registry.render(id, new GuideContext(guide.endpoint(), guide.protocol(), guide.service(),
                guide.authentication(), guide.collectorId(), new Setup(null, null, hybrid, null, null), guide.host()));
    }

    private void assertCommonSteps(List<GuideBlock> blocks) {
        assertTrue(blocks.stream().anyMatch(block -> block.type() == BlockType.ENVIRONMENT));
        assertTrue(blocks.stream().anyMatch(block -> block.type() == BlockType.CODE));
        assertTrue(blocks.stream().anyMatch(block -> block.type() == BlockType.NOTE));
        assertTrue(blocks.stream().anyMatch(block -> block.type() == BlockType.CHECK));
    }

    private void assertDetectionResourceContext(String content) {
        assertTrue(content.contains(
                "OTEL_RESOURCE_ATTRIBUTES=service.name=checkout-api,"
                        + "service.namespace=commerce,deployment.environment.name=prod"));
    }

    private String content(List<GuideBlock> blocks) {
        return blocks.stream()
                .map(GuideBlock::content)
                .filter(java.util.Objects::nonNull)
                .collect(java.util.stream.Collectors.joining("\n"));
    }
}
