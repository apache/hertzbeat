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

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.IntakeEndpoint;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.TransportSecurity;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;

/** Structured templates for Collector and managed-source recipes. */
final class InstrumentationSourceGuideV2Templates {

    private static final String TOKEN = "${HERTZBEAT_TOKEN}";
    private static final String TOKEN_NAME = "authorizationToken";

    private InstrumentationSourceGuideV2Templates() {
    }

    static List<GuideBlock> hybridCollector(GuideContext context) {
        String environment = hybridEnvironment(context, Receiver.OTLP) + "\n"
                + "export HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT=127.0.0.1:4317\n"
                + "export HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT=127.0.0.1:4318";
        String configuration = runtimePrefix(context, false)
                + "    otlp-grpc-endpoint: ${HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT}\n"
                + "    otlp-http-endpoint: ${HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT}";
        return hybridBlocks(context, environment, configuration);
    }

    static List<GuideBlock> openTelemetry(GuideContext context) {
        String id = collectorExporterId(context);
        if (context.merging()) {
            String collector = "instrumentation.location.otel_collector";
            return List.of(environmentBlock(context, collector),
                    fragment("merge_source", collector, "yaml", collectorExporter(context)),
                    fragment("merge_pipeline", collector, "yaml", "- " + id), validateSignals());
        }
        String config = """
                receivers:
                  otlp:
                    protocols:
                      http:
                        endpoint: 127.0.0.1:4318
                      grpc:
                        endpoint: 127.0.0.1:4317
                """ + collectorExporter(context) + """
                service:
                  pipelines:
                    metrics:
                      receivers: [otlp]
                      exporters: [%1$s]
                    logs:
                      receivers: [otlp]
                      exporters: [%1$s]
                    traces:
                      receivers: [otlp]
                      exporters: [%1$s]
                """.formatted(id);
        String location = "instrumentation.location.otel_collector";
        return List.of(
                explanatory("collector_setup", BlockType.NOTE, "instrumentation.v2.block.configure_source",
                        "instrumentation.v2.note.standalone_collector", location),
                LinuxContrib.install(),
                environmentBlock(context, location),
                sourceBlock(config, location),
                copyable("start_collector", BlockType.COMMAND, "instrumentation.v2.block.start_collector",
                        location, "bash", "./.hertzbeat-contrib/otelcol-contrib --config collector.yaml"),
                validateSignals());
    }

    static List<GuideBlock> logstash(GuideContext context) {
        String configuration = logBridge(context, "logstash", "tcp_log",
                "    listen_address: 127.0.0.1:2256\n"
                + "    operators:\n"
                + "      - type: json_parser\n"
                + "        on_error: send_quiet\n");
        String pipeline = """
                input { stdin {} }
                output {
                  tcp {
                    codec => json_lines
                    host => "127.0.0.1"
                    port => 2256
                  }
                }
                """;
        String collector = "instrumentation.location.otel_collector";
        String logstash = "instrumentation.location.logstash";
        if (context.merging()) {
            return bridgeSteps(context, "logstash", configuration, List.of(
                    fragment("merge_logstash", logstash, "text", pipeline.substring(pipeline.indexOf("output {")))));
        }
        return List.of(
                explanatory("logstash_bridge", BlockType.NOTE, "instrumentation.v2.block.configure_source",
                        "instrumentation.v2.note.logstash_bridge", collector),
                LinuxContrib.install(),
                environmentBlock(context, collector),
                sourceBlock(configuration, collector),
                copyable("start_collector", BlockType.COMMAND, "instrumentation.v2.block.start_collector",
                        collector, "bash", "./.hertzbeat-contrib/otelcol-contrib --config otel-logstash.yaml"),
                copyable("configure_logstash", BlockType.CODE, "instrumentation.v2.block.configure_logstash",
                        logstash, "text", pipeline),
                copyable("start_logstash", BlockType.COMMAND, "instrumentation.v2.block.start_logstash",
                        logstash, "bash", "bin/logstash -f logstash.conf"),
                sampleLine(context, logstash, "-jvm"),
                validateSignals());
    }

    private static String logBridge(GuideContext context, String id, String receiver, String settings) {
        String input = receiver + "/" + id;
        String processor = "transform/" + id + "_context";
        return "# OpenTelemetry Collector config\n"
                + "receivers:\n  " + input + ":\n" + settings
                + collectorExporter(context)
                + "processors:\n  " + processor + ":\n"
                + "    log_statements:\n"
                + "      - context: resource\n"
                + "        statements:\n"
                + context.service().resourceAttributes().entrySet().stream()
                        .map(entry -> logStatement(entry.getKey(), entry.getValue(), "service.instance.id".equals(entry.getKey())))
                        .collect(Collectors.joining())
                + (context.service().endpoint() == null ? "" : "      - context: log\n        statements:\n"
                        + logStatement("http.route", context.service().endpoint(), true))
                + "service:\n"
                + "  pipelines:\n"
                + "    logs/" + id + ":\n"
                + "      receivers: [" + input + "]\n"
                + "      processors: [" + processor + "]\n"
                + "      exporters: [" + collectorExporterId(context) + "]\n";
    }

    static List<GuideBlock> fluentBit(GuideContext context) {
        return forward(context, "fluent_bit", """
                pipeline:
                  inputs:
                    - name: tail
                      path: ./hertzbeat-sample.log
                      tag: hertzbeat
                      db: ./fluent-bit-offset.db
                      read_from_head: true
                      refresh_interval: 1
                  outputs:
                    - name: forward
                      match: hertzbeat
                      host: 127.0.0.1
                      port: 24224
                      retain_metadata_in_forward_mode: false
                """, "yaml", "fluent-bit -c fluent-bit.yaml");
    }

    static List<GuideBlock> fluentd(GuideContext context) {
        return forward(context, "fluentd", """
                <source>
                  @type tail
                  path ./hertzbeat-sample.log
                  pos_file ./fluentd.pos
                  read_from_head true
                  refresh_interval 1
                  tag hertzbeat
                  <parse>
                    @type none
                  </parse>
                </source>
                <match hertzbeat>
                  @type forward
                  heartbeat_type transport
                  <server>
                    host 127.0.0.1
                    port 24224
                  </server>
                  <buffer>
                    @type file
                    path ./fluentd-buffer
                    flush_interval 1s
                  </buffer>
                </match>
                """, "text", "fluentd --no-supervisor -c fluentd.conf");
    }

    private static List<GuideBlock> forward(
            GuideContext context, String id, String config, String language, String command) {
        String location = "instrumentation.location." + id;
        String yaml = logBridge(context, id, "fluent_forward", "    endpoint: 127.0.0.1:24224\n");
        if (context.merging()) {
            String addition = id.equals("fluent_bit") ? """
                    - name: forward
                      match: '%s'
                      host: 127.0.0.1
                      port: 24224
                      retain_metadata_in_forward_mode: false
                    """.formatted(context.setup().launch().target()) : """
                    <store>
                      @type forward
                      heartbeat_type transport
                      <server>
                        host 127.0.0.1
                        port 24224
                      </server>
                      <buffer>
                        flush_interval 1s
                      </buffer>
                    </store>
                    """;
            return bridgeSteps(context, id, yaml, List.of(fragment("merge_" + id, location, language, addition)));
        }
        return bridgeSteps(context, id, yaml, List.of(
                copyable("configure_sender", BlockType.CODE, "instrumentation.v2.block.configure_" + id,
                        location, language, config),
                copyable("start_sender", BlockType.COMMAND, "instrumentation.v2.block.start_sender",
                        location, "bash", command)));
    }

    static List<GuideBlock> syslog(GuideContext context) {
        String yaml = logBridge(context, "syslog", "syslog",
                "    tcp:\n      listen_address: 127.0.0.1:15514\n    protocol: rfc5424\n");
        if (context.merging()) {
            String tag = context.setup().launch().target();
            String location = "instrumentation.location.syslog";
            return bridgeSteps(context, "syslog", yaml, List.of(
                    fragment("merge_syslog", location, "text", """
                            if $programname == '%s' then {
                              action(type="omfwd" target="127.0.0.1" port="15514" protocol="tcp"
                                     template="RSYSLOG_SyslogProtocol23Format" queue.type="LinkedList")
                            }
                            """.formatted(tag)),
                    copyable("send_syslog", BlockType.COMMAND, "instrumentation.v2.block.send_syslog",
                            location, "bash", "logger --tag " + tag + " -- '" + context.service().name() + "-rfc5424'")));
        }
        return bridgeSteps(context, "syslog", yaml, List.of(
                copyable("send_syslog", BlockType.COMMAND, "instrumentation.v2.block.send_syslog",
                        "instrumentation.location.syslog", "bash",
                        "logger --tcp --server 127.0.0.1 --port 15514 --rfc5424 --tag hertzbeat")));
    }

    private static List<GuideBlock> bridgeSteps(
            GuideContext context, String id, String yaml, List<GuideBlock> senderSteps) {
        String collector = "instrumentation.location.otel_collector";
        List<GuideBlock> blocks = new ArrayList<>();
        boolean logstash = "logstash".equals(id);
        blocks.add(explanatory("external_logs", BlockType.NOTE, "instrumentation.v2.block.configure_source",
                logstash ? "instrumentation.v2.note.logstash_bridge" : "instrumentation.v2.note.external_logs", collector));
        blocks.add(LinuxContrib.install());
        blocks.add(environmentBlock(context, collector));
        blocks.add(sourceBlock(yaml, collector));
        blocks.add(copyable("start_collector", BlockType.COMMAND, "instrumentation.v2.block.start_collector",
                collector, "bash", "./.hertzbeat-contrib/otelcol-contrib --config "
                        + (logstash ? "otel-logstash.yaml" : "otel-logs.yaml")));
        if (context.merging()) {
            blocks.addAll(senderSteps);
            blocks.add(validateSignals());
            return List.copyOf(blocks);
        }
        if (!"syslog".equals(id)) {
            blocks.add(createSample());
        }
        blocks.addAll(senderSteps);
        blocks.add("syslog".equals(id)
                ? sampleLine(context, "instrumentation.location.syslog", "-rfc5424")
                : appendSample(context, "./hertzbeat-sample.log", "-initial"));
        blocks.add(explanatory("send_log_line", BlockType.NOTE, "instrumentation.v2.block.send_log_line",
                "instrumentation.v2.note." + id, "instrumentation.location." + id));
        blocks.add(validateSignals());
        return List.copyOf(blocks);
    }

    private static String logStatement(String key, String value, boolean ifMissing) {
        String attribute = "attributes[\"" + key + "\"]";
        String literal = value.replace("'", "''").replace("$", "$$");
        return "          - 'set(" + attribute + ", \"" + literal + "\")"
                + (ifMissing ? " where " + attribute + " == nil" : "") + "'\n";
    }

    static List<GuideBlock> vector(GuideContext context) {
        String install = """
                (
                  set -eu
                  umask 077
                %s
                  getconf GNU_LIBC_VERSION
                  test -x /usr/bin/python3
                  mkdir -p .hertzbeat-vector/state
                  cd .hertzbeat-vector
                  tmp=$(mktemp -d ./download.XXXXXXXX)
                  trap 'rm -rf "$tmp"' EXIT
                  curl -fLsS --retry 3 -o "$tmp/vector.tar.gz" "$url"
                  echo "$sum  $tmp/vector.tar.gz" | sha256sum -c -
                  tar -xzOf "$tmp/vector.tar.gz" --wildcards '*/bin/vector' > "$tmp/vector"
                  chmod 700 "$tmp/vector"
                  "$tmp/vector" --version
                  mv "$tmp/vector" ./vector
                )
                """.formatted(InstrumentationSourceGuideV2Registry.VECTOR_ARCHIVES.select());
        String file = """
                data_dir: ./.hertzbeat-vector/state
                acknowledgements:
                  enabled: true
                sources:
                  sample_file:
                    type: file
                    include: [./hertzbeat-sample.log]
                    read_from: beginning
                    fingerprint:
                      strategy: device_and_inode
                """;
        String input = context.merging() ? "'" + context.setup().launch().target() + "'" : "sample_file";
        String transform = context.merging() ? "hertzbeat_resource_logs" : "to_otlp_resource_logs";
        String configuration = (context.merging() ? "" : file) + """
                transforms:
                  %s:
                    type: remap
                    inputs: [%s]
                """.formatted(transform, input)
                + "    source: |-\n"
                + "      event = .\n"
                + "      event_time = if is_timestamp(.timestamp) { .timestamp } else { "
                + "parse_timestamp(.timestamp, format: \"%+\") ?? now() }\n"
                + "      . = {\"resourceLogs\": [{\"resource\": {\"attributes\": "
                + vectorAttributes(context.service().resourceAttributes())
                + "}, \"scopeLogs\": [{\"logRecords\": [{"
                + "\"timeUnixNano\": to_unix_timestamp!(event_time, unit: \"nanoseconds\"), "
                + (context.service().endpoint() == null ? "" : "\"attributes\": "
                        + vectorAttributes(Map.of("http.route", context.service().endpoint())) + ", ")
                + "\"body\": {\"stringValue\": "
                + "encode_json(event)}}]}]}]}\n"
                + "sinks:\n"
                + "  hertzbeat_otlp:\n"
                + "    type: opentelemetry\n"
                + "    inputs: [" + transform + "]\n"
                + "    protocol: http\n"
                + "    uri: " + signalEndpoint(context.endpoint(), "logs") + "\n"
                + "    method: post\n"
                + "    encoding:\n"
                + "      codec: otlp\n"
                + vectorAuthorization(context);
        String vector = "instrumentation.location.vector";
        if (context.merging()) {
            return List.of(environmentBlock(context, vector),
                    fragment("merge_source", vector, "yaml", configuration), validateSignals());
        }
        return List.of(
                explanatory("vector_checkpoints", BlockType.NOTE, "instrumentation.v2.block.configure_source",
                        "instrumentation.v2.note.vector_checkpoints", vector),
                copyable("install_vector", BlockType.DOWNLOAD, "instrumentation.v2.block.install_vector",
                        vector, "bash", install),
                environmentBlock(context, vector),
                sourceBlock(configuration, vector),
                createSample(),
                copyable("start_vector", BlockType.COMMAND, "instrumentation.v2.block.start_vector",
                        vector, "bash", "./.hertzbeat-vector/vector --config vector.yaml"),
                appendSample(context, "./hertzbeat-sample.log", "-start"),
                validateSignals());
    }

    private static GuideBlock sampleLine(GuideContext context, String location, String suffix) {
        return copyable("sample_line", BlockType.CODE, "instrumentation.v2.block.sample_line",
                location, "text", context.service().name() + suffix);
    }

    private static GuideBlock createSample() {
        return copyable("create_sample", BlockType.COMMAND, "instrumentation.v2.block.create_sample",
                "instrumentation.location.application_host", "bash", "touch ./hertzbeat-sample.log");
    }

    private static GuideBlock appendSample(GuideContext context, String path, String suffix) {
        return copyable("append_sample", BlockType.COMMAND, "instrumentation.v2.block.append_sample",
                "instrumentation.location.application_host", "bash",
                "printf '%s\\n' '" + context.service().name() + suffix + "' >> '" + path + "'");
    }

    private static String vectorAttributes(Map<String, String> attributes) {
        return JsonUtil.toJson(attributes.entrySet().stream()
                .map(entry -> Map.of("key", entry.getKey(), "value", Map.of("stringValue", entry.getValue())))
                .toList()).replace("$", "$$");
    }

    static List<GuideBlock> hostMetrics(GuideContext context) {
        String environment = hybridEnvironment(context, Receiver.HOST)
                + "\nexport HERTZBEAT_OTEL_HOST_METRICS_INTERVAL=" + context.setup().hybrid().intervalSeconds() + "s";
        String configuration = runtimePrefix(context, true)
                + "    host-metrics-interval: ${HERTZBEAT_OTEL_HOST_METRICS_INTERVAL}";
        return hybridBlocks(context, environment, configuration);
    }

    static List<GuideBlock> prometheus(GuideContext context) {
        var setup = context.setup().hybrid();
        String configuration = runtimePrefix(context, false)
                + "    prometheus-targets:\n"
                + "      - name: \"" + context.service().name() + "\"\n"
                + "        endpoint: '" + setup.metricsUrl() + "'\n"
                + "        interval: " + setup.intervalSeconds() + "s\n"
                + "        timeout: " + setup.timeoutSeconds() + "s";
        var steps = new ArrayList<>(hybridBlocks(context, hybridEnvironment(context, Receiver.PROMETHEUS), configuration));
        var launch = context.setup().launch();
        if (launch != null && "sample".equals(launch.mode())) {
            steps.addFirst(copyable("start_demo_target", BlockType.COMMAND, "instrumentation.v2.block.start_demo_target",
                    "instrumentation.location.local_sender", "bash", localExporter()));
        }
        return List.copyOf(steps);
    }

    private static String localExporter() {
        return """
                python3 - <<'PY'
                from http.server import BaseHTTPRequestHandler, HTTPServer

                class Metrics(BaseHTTPRequestHandler):
                    def do_GET(self):
                        if self.path != '/metrics':
                            self.send_error(404)
                            return
                        self.send_response(200)
                        self.send_header('Content-Type', 'text/plain; version=0.0.4')
                        self.end_headers()
                        self.wfile.write(b'# TYPE hertzbeat_sample_queue_depth gauge\\nhertzbeat_sample_queue_depth 42\\n')

                with HTTPServer(('127.0.0.1', 19512), Metrics) as server:
                    print('http://127.0.0.1:19512/metrics', flush=True)
                    server.serve_forever()
                PY""";
    }

    static List<GuideBlock> fileLogs(GuideContext context) {
        var setup = context.setup().hybrid();
        String path = setup.logPath();
        String configuration = runtimePrefix(context, false)
                + "    file-log-allow-roots:\n"
                + "      - " + path.substring(0, path.lastIndexOf('/')) + "\n"
                + "    file-log-profiles:\n"
                + "      '" + setup.pathProfile() + "':\n"
                + "        - " + path + "\n"
                + "    file-log-sources:\n"
                + "      - name: \"" + context.service().name() + "\"\n"
                + "        path-profile: '" + setup.pathProfile() + "'";
        var steps = new ArrayList<>(hybridBlocks(context, hybridEnvironment(context, Receiver.FILE), configuration));
        if (!context.merging() && path.endsWith("/*.log")) {
            String example = path.substring(0, path.lastIndexOf('/') + 1) + "hertzbeat-sample.log";
            steps.add(2, copyable("create_sample", BlockType.COMMAND, "instrumentation.v2.block.create_sample",
                    "instrumentation.location.hertzbeat_collector", "bash", "touch '" + example + "'"));
            steps.add(steps.size() - 1, appendSample(context, example, "-initial"));
        }
        return List.copyOf(steps);
    }

    static List<GuideBlock> nginx(GuideContext context) {
        String configuration = runtimePrefix(context, false)
                + "    file-log-allow-roots:\n"
                + "      - /var/log/nginx\n"
                + "    file-log-profiles:\n"
                + "      nginx-access:\n"
                + "        - /var/log/nginx/access.log\n"
                + "    file-log-sources:\n"
                + "      - name: \"" + context.service().name() + "\"\n"
                + "        path-profile: nginx-access\n";
        List<GuideBlock> steps = new ArrayList<>(hybridBlocks(context, hybridEnvironment(context, Receiver.FILE), configuration));
        steps.addFirst(explanatory("nginx_access", BlockType.NOTE, "instrumentation.v2.block.configure_source",
                "instrumentation.v2.note.nginx", "instrumentation.location.nginx"));
        String target = context.setup().hybrid().requestUrl();
        if (target != null) {
            steps.add(steps.size() - 1, copyable("send_nginx", BlockType.COMMAND, "instrumentation.v2.block.send_nginx",
                    "instrumentation.location.local_sender", "bash",
                    "curl --silent --show-error --output /dev/null --write-out 'HTTP %{http_code}\\n' '" + target + "'"));
        }
        return List.copyOf(steps);
    }

    private static GuideBlock fragment(String id, String location, String syntax, String content) {
        return copyable(id, BlockType.CODE, "instrumentation.instructions.title." + id, location, syntax, content);
    }

    private static List<GuideBlock> hybridBlocks(GuideContext context, String environment, String configuration) {
        String location = "instrumentation.location.hertzbeat_collector";
        var env = copyable("configure_environment", BlockType.ENVIRONMENT, "instrumentation.v2.block.configure_environment",
                location, "bash", environment);
        if (context.merging()) {
            return List.of(env, fragment("merge_source", location, "yaml", configuration), validateSignals());
        }
        return List.of(env,
                sourceBlock(configuration, location),
                explanatory("restart_source", BlockType.NOTE, "instrumentation.v2.block.restart_source",
                        "instrumentation.v2.note.restart_source", location),
                copyable("start_collector", BlockType.COMMAND, "instrumentation.v2.block.start_managed",
                        location, "bash", "SPRING_CONFIG_ADDITIONAL_LOCATION=\"file:$PWD/wizard.yml\" bash bin/startup.sh"),
                validateSignals());
    }

    private static GuideBlock environmentBlock(GuideContext context, String location) {
        return copyable("configure_environment", BlockType.ENVIRONMENT, "instrumentation.v2.block.configure_environment",
                location, "bash", tokenEnvironment(context));
    }

    private static GuideBlock sourceBlock(String configuration, String location) {
        return copyable("configure_source", BlockType.CODE, "instrumentation.v2.block.configure_source",
                location, "yaml", configuration);
    }

    private static GuideBlock validateSignals() {
        return explanatory("validate_signals", BlockType.CHECK, "instrumentation.v2.block.validate_signals",
                "instrumentation.v2.check.detect_scoped_signals", "instrumentation.location.hertzbeat_ui");
    }

    private static GuideBlock copyable(
            String id,
            BlockType type,
            String titleKey,
            String locationKey,
            String language,
            String content) {
        return new GuideBlock(
                id,
                type,
                titleKey,
                null,
                locationKey,
                language,
                content,
                null,
                content.contains(TOKEN) ? List.of(TOKEN_NAME) : List.of());
    }

    private static GuideBlock explanatory(
            String id, BlockType type, String titleKey, String bodyKey, String locationKey) {
        return new GuideBlock(
                id, type, titleKey, bodyKey, locationKey, null, null, null, List.of());
    }

    private static String tokenEnvironment(GuideContext context) {
        return bearer(context)
                ? "export HERTZBEAT_TOKEN=" + TOKEN
                : "# This intake profile requires no authentication environment variable.";
    }

    private enum Receiver {
        FILE, HOST, PROMETHEUS, OTLP
    }

    private static String hybridEnvironment(GuideContext context, Receiver receiver) {
        String exports = hybridExports(context, receiver == Receiver.HOST);
        if (!context.merging()) {
            return exports + "export OTEL_RESOURCE_ATTRIBUTES=" + resourceAttributes(context);
        }
        StringBuilder checks = new StringBuilder("export OTEL_RESOURCE_ATTRIBUTES=\"${OTEL_RESOURCE_ATTRIBUTES:-")
                .append(resourceAttributes(context)).append("}\"\n");
        if (receiver == Receiver.OTLP) {
            checks.append(requireLoopback("HERTZBEAT_OTLP_GRPC_LISTEN_ENDPOINT", 4317))
                    .append(requireLoopback("HERTZBEAT_OTLP_HTTP_LISTEN_ENDPOINT", 4318));
        }
        // Even an OTLP probe inherits omitted attributes. Only namespace and environment are strict when blank.
        var attributes = context.service().resourceAttributes();
        for (String key : List.of("service.namespace", "deployment.environment.name")) {
            if (!attributes.containsKey(key)) {
                checks.append(requireEmptyScope(key));
            }
        }
        // Incoming OTLP attributes, Prometheus job/instance and per-file names win over environment detection.
        attributes.forEach((key, value) -> {
            if (receiver != Receiver.OTLP && !key.equals("service.name")
                    && !(receiver == Receiver.PROMETHEUS && key.equals("service.instance.id"))) {
                // URLEncoder preserves '*'. Match the literal value without treating it as a Bash pattern.
                checks.append("case \",$OTEL_RESOURCE_ATTRIBUTES,\" in\n")
                        .append("  *,\"").append(key).append('=').append(resourceValue(value)).append("\",*) ;;\n")
                        .append("  *) echo 'FAIL: shared OTEL_RESOURCE_ATTRIBUTES ").append(key)
                        .append("' >&2; return 1 ;;\n")
                        .append("esac\n");
            }
        });
        if (receiver == Receiver.HOST) {
            checks.append(hostService(resourceValue(context.service().name())));
        }
        return checks.append(exports).toString().stripTrailing();
    }

    private static String requireEmptyScope(String key) {
        return """
                if [[ ,$OTEL_RESOURCE_ATTRIBUTES =~ ,[[:space:]]*"%1$s"[[:space:]]*=[[:space:]]*[^,[:space:]] ]]; then
                  echo 'FAIL: shared OTEL_RESOURCE_ATTRIBUTES %1$s is set. Edit the guide, enter the existing value and regenerate.' >&2
                  return 1
                fi
                """.formatted(key);
    }

    private static String requireLoopback(String name, int port) {
        return "case \"${" + name + ":-127.0.0.1:" + port + "}\" in\n"
                + "  127.0.0.1:" + port + ") ;;\n"
                + "  *) echo 'FAIL: " + name + "' >&2; return 1 ;;\n"
                + "esac\n";
    }

    private static String hostService(String name) {
        // Only the first host receiver needs a default name. Keep all unrelated attributes in the sourced Bash file.
        return """
                case ",$OTEL_RESOURCE_ATTRIBUTES," in
                  *,service.name=%1$s,*) ;;
                  *)
                    [ "${HERTZBEAT_OTEL_HOST_METRICS_ENABLED:-}" = false ] || { echo 'FAIL: active host service.name' >&2; return 1; }
                    IFS=, read -ra hb_merge_attrs <<< "$OTEL_RESOURCE_ATTRIBUTES"
                    OTEL_RESOURCE_ATTRIBUTES=service.name=%1$s
                    for hb_attr in "${hb_merge_attrs[@]}"; do
                      case "$hb_attr" in service.name=*|'') ;; *) OTEL_RESOURCE_ATTRIBUTES="$OTEL_RESOURCE_ATTRIBUTES,$hb_attr" ;; esac
                    done
                    unset hb_merge_attrs hb_attr ;;
                esac
                """.formatted(name);
    }

    private static String resourceAttributes(GuideContext context) {
        return context.service().resourceAttributes().entrySet().stream()
                .map(entry -> entry.getKey() + "=" + resourceValue(entry.getValue()))
                .collect(Collectors.joining(","));
    }

    private static String hybridExports(GuideContext context, boolean hostMetrics) {
        var setup = context.setup().hybrid();
        // The packaged configuration concatenates MANAGER_HOST and MANAGER_IP.
        String management = context.merging() ? "" : "unset MANAGER_IP\n"
                + "export IDENTITY=" + setup.identity() + "\n"
                + "export MODE=public\n"
                + "export MANAGER_HOST=" + setup.managerHost() + "\n"
                + "export MANAGER_PORT=" + setup.managerPort() + "\n"
                + (setup.collectorIp() == null ? "unset COLLECTOR_IP\n" : "export COLLECTOR_IP=" + setup.collectorIp() + "\n");
        return management + "export HERTZBEAT_OTEL_RUNTIME_ENABLED=true\n"
                + (hostMetrics || !context.merging() ? "export HERTZBEAT_OTEL_HOST_METRICS_ENABLED=" + hostMetrics + "\n" : "")
                + "export HERTZBEAT_OTLP_HTTP_ENDPOINT='" + context.endpoint().replace("'", "'\"'\"'") + "'\n"
                + (bearer(context) ? "export HERTZBEAT_OTLP_TOKEN=" + TOKEN + "\n" : "");
    }

    private static String resourceValue(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static String runtimePrefix(GuideContext context, boolean hostMetrics) {
        return "collector:\n"
                + "  otel-runtime:\n"
                + "    enabled: ${HERTZBEAT_OTEL_RUNTIME_ENABLED}\n"
                + "    export-endpoint: ${HERTZBEAT_OTLP_HTTP_ENDPOINT}\n"
                + (!context.merging() || hostMetrics
                        ? "    host-metrics-enabled: ${HERTZBEAT_OTEL_HOST_METRICS_ENABLED}\n" : "")
                + tokenProperty(context);
    }

    private static String tokenProperty(GuideContext context) {
        return bearer(context) ? "    token: ${HERTZBEAT_OTLP_TOKEN}\n" : "";
    }

    private static String collectorExporterId(GuideContext context) {
        return "grpc".equals(context.protocol()) ? "otlp_grpc/hertzbeat" : "otlp_http/hertzbeat";
    }

    private static String collectorExporter(GuideContext context) {
        String endpoint = context.endpoint();
        String tls = "";
        if ("grpc".equals(context.protocol())) {
            IntakeEndpoint grpc = IntakeEndpoint.fromUrl(endpoint);
            endpoint = grpc.grpcAuthority();
            // An IPv6 authority starts with '[' and would open a YAML flow sequence.
            if (endpoint.startsWith("[")) {
                endpoint = "'" + endpoint + "'";
            }
            if (grpc.security() == TransportSecurity.PLAINTEXT) {
                tls = "    tls:\n      insecure: true\n";
            }
        }
        return "exporters:\n"
                + "  " + collectorExporterId(context) + ":\n"
                + "    endpoint: " + endpoint + "\n"
                + tls + collectorAuthorization(context);
    }

    private static String collectorAuthorization(GuideContext context) {
        return bearer(context)
                ? "    headers:\n      Authorization: \"Bearer ${env:HERTZBEAT_TOKEN}\"\n"
                : "";
    }

    private static String vectorAuthorization(GuideContext context) {
        if (!bearer(context)) {
            return "";
        }
        // Since Vector 0.64, ordinary environment interpolation is off by default. Resolve only this secret.
        return """
                    request:
                      headers:
                        Authorization: "Bearer SECRET[hertzbeat.token]"
                secret:
                  hertzbeat:
                    type: exec
                    command:
                      - /usr/bin/python3
                      - -c
                      - |
                        import json, os
                        print(json.dumps({"token": {"value": os.environ["HERTZBEAT_TOKEN"], "error": None}}))
                """;
    }

    private static boolean bearer(GuideContext context) {
        return context.authentication() == Authentication.BEARER_TOKEN;
    }

    private static String signalEndpoint(String endpoint, String signal) {
        return endpoint.endsWith("/") ? endpoint + "v1/" + signal : endpoint + "/v1/" + signal;
    }
}
