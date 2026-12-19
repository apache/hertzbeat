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

package org.apache.hertzbeat.observability.instrumentation.v2.service;

import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.OfficialComponent;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;

/** Fragments for an existing project. The caller keeps its own entry point, business logic and build. */
final class LinuxSdkProjectGuide {

    private LinuxSdkProjectGuide() {
    }

    static void add(List<GuideBlock> blocks, RecipeOption recipe) {
        var component = recipe.components().getFirst();
        switch (recipe.language()) {
            case RUBY -> ruby(blocks, component);
            case RUST -> rust(blocks, component);
            case ELIXIR -> elixir(blocks, component);
            case SWIFT -> swift(blocks, component);
            default -> throw new IllegalArgumentException("Unknown SDK project");
        }
    }

    private static GuideBlock code(String id, String language, String content) {
        return new GuideBlock(id, BlockType.CODE, "instrumentation.v2.block." + id,
                null, LaunchGuide.HOST, language, content, null, List.of());
    }

    private static void ruby(List<GuideBlock> blocks, OfficialComponent sdk) {
        var gems = new StringBuilder(gem("opentelemetry-sdk", sdk.version()));
        sdk.dependencies().forEach(d -> gems.append(gem(d.name(), d.version())));
        blocks.add(code("sdk_setup", "ruby", gems.toString()));
        blocks.add(code("sdk_example", "ruby", """
                require 'opentelemetry/sdk'
                require 'opentelemetry/exporter/otlp'
                require 'opentelemetry-logs-sdk'
                require 'opentelemetry/exporter/otlp_logs'
                require 'opentelemetry-metrics-sdk'
                require 'opentelemetry/exporter/otlp_metrics'

                OpenTelemetry::SDK.configure
                module StockTelemetry
                  TRACER = OpenTelemetry.tracer_provider.tracer('inventory')
                  LOGGER = OpenTelemetry.logger_provider.logger(name: 'inventory')
                  CALLS = OpenTelemetry.meter_provider.meter('inventory').create_counter('hertzbeat_operation_calls')

                  def self.reserve_stock
                    TRACER.in_span('reserveStock') do |span|
                      CALLS.add(1)
                      LOGGER.on_emit(timestamp: Time.now, severity_text: 'INFO', body: 'Started reserveStock')
                      yield span.context.hex_trace_id
                    end
                  end
                end

                at_exit do
                  OpenTelemetry.meter_provider.force_flush
                  OpenTelemetry.logger_provider.force_flush
                  OpenTelemetry.tracer_provider.force_flush
                end
                """));
        blocks.add(code("sdk_call", "ruby", """
                # Once per process, before accepting requests
                require_relative 'stock_telemetry'

                # Inside the request or worker
                StockTelemetry.reserve_stock do |trace_id|
                  puts "trace-id #{trace_id}"
                  reserve_stock
                end
                """));
    }

    private static String gem(String name, String version) {
        return "gem '" + name + "', '" + version + "', require: false\n";
    }

    private static void rust(List<GuideBlock> blocks, OfficialComponent sdk) {
        blocks.add(code("sdk_setup", "toml", """
                opentelemetry = "=%s"
                opentelemetry_sdk = "=%s"
                opentelemetry-otlp = "=%s"
                """.formatted(sdk.dependencyVersion("opentelemetry"), sdk.version(), sdk.dependencyVersion("opentelemetry-otlp"))));
        blocks.add(code("sdk_example", "rust", """
                use opentelemetry::{
                    logs::{LogRecord, Logger, LoggerProvider, Severity},
                    metrics::{Counter, MeterProvider},
                    trace::{TraceContextExt, TraceId, Tracer, TracerProvider},
                };
                use opentelemetry_otlp::{LogExporter, MetricExporter, SpanExporter};
                use opentelemetry_sdk::{
                    logs::SdkLoggerProvider, metrics::SdkMeterProvider, trace::SdkTracerProvider,
                };

                pub struct StockTelemetry {
                    traces: SdkTracerProvider,
                    logs: SdkLoggerProvider,
                    metrics: SdkMeterProvider,
                    calls: Counter<u64>,
                }

                impl StockTelemetry {
                    pub fn start() -> Result<Self, Box<dyn std::error::Error>> {
                        let traces = SdkTracerProvider::builder()
                            .with_simple_exporter(SpanExporter::builder().with_http().build()?).build();
                        let logs = SdkLoggerProvider::builder()
                            .with_simple_exporter(LogExporter::builder().with_http().build()?).build();
                        let metrics = SdkMeterProvider::builder()
                            .with_periodic_exporter(MetricExporter::builder().with_http().build()?).build();
                        let calls = metrics.meter("inventory").u64_counter("hertzbeat_operation_calls").build();
                        Ok(Self { traces, logs, metrics, calls })
                    }

                    pub fn reserve_stock<T>(&self, work: impl FnOnce(TraceId) -> T) -> T {
                        self.traces.tracer("inventory").in_span("reserveStock", |cx| {
                            let span = cx.span();
                            let sc = span.span_context();
                            self.calls.add(1, &[]);
                            let logger = self.logs.logger("inventory");
                            let mut record = logger.create_log_record();
                            record.set_body("Started reserveStock".into());
                            record.set_timestamp(std::time::SystemTime::now());
                            record.set_severity_number(Severity::Info);
                            record.set_trace_context(sc.trace_id(), sc.span_id(), Some(sc.trace_flags()));
                            logger.emit(record);
                            work(sc.trace_id())
                        })
                    }

                    pub fn shutdown(self) -> Result<(), Box<dyn std::error::Error>> {
                        let logs = self.logs.shutdown();
                        let traces = self.traces.shutdown();
                        let metrics = self.metrics.shutdown();
                        logs?;
                        traces?;
                        metrics?;
                        Ok(())
                    }
                }
                """));
        blocks.add(code("sdk_call", "rust", """
                // Once at startup, in a function returning Result
                #[path = "stock_telemetry.rs"]
                mod stock_telemetry;
                let telemetry = stock_telemetry::StockTelemetry::start()?;

                // Inside the request or worker
                telemetry.reserve_stock(|trace_id| {
                    println!("trace-id {trace_id}");
                    reserve_stock()
                });

                // Once at shutdown, after requests finish
                telemetry.shutdown()?;
                """));
    }

    private static void elixir(List<GuideBlock> blocks, OfficialComponent sdk) {
        blocks.add(code("sdk_setup", "elixir", """
                {:opentelemetry_api, "%s"},
                {:opentelemetry_exporter, "%s"},
                {:opentelemetry, "%s"}
                """.formatted(sdk.dependencyVersion("opentelemetry_api"),
                sdk.dependencyVersion("opentelemetry_exporter"), sdk.version())));
        blocks.add(code("sdk_target", "elixir", """
                import Config
                config :opentelemetry, span_processor: :simple, traces_exporter: :otlp
                """));
        blocks.add(code("sdk_example", "elixir", """
                defmodule StockTelemetry do
                  require OpenTelemetry.Tracer, as: Tracer

                  def reserve_stock(work) do
                    Tracer.with_span "reserveStock" do
                      trace_id = OpenTelemetry.Span.hex_trace_id(Tracer.current_span_ctx())
                      work.(trace_id)
                    end
                  end
                end
                """));
        blocks.add(code("sdk_call", "elixir", """
                # Inside the request or worker
                StockTelemetry.reserve_stock(fn trace_id ->
                  IO.puts("trace-id #{trace_id}")
                  Inventory.reserve_stock()
                end)

                # In the application shutdown hook
                :ok = :otel_tracer_provider.force_flush()
                """));
    }

    private static void swift(List<GuideBlock> blocks, OfficialComponent sdk) {
        blocks.add(code("sdk_setup", "swift", """
                .package(url: "https://github.com/open-telemetry/opentelemetry-swift.git", exact: "%s"),
                .package(url: "https://github.com/open-telemetry/opentelemetry-swift-core.git", exact: "%s")
                """.formatted(sdk.dependencyVersion("OpenTelemetryProtocolExporterHTTP"), sdk.version())));
        blocks.add(code("sdk_target", "swift", """
                .product(name: "OpenTelemetryApi", package: "opentelemetry-swift-core"),
                .product(name: "OpenTelemetrySdk", package: "opentelemetry-swift-core"),
                .product(name: "OpenTelemetryProtocolExporterHTTP", package: "opentelemetry-swift")
                """));
        blocks.add(code("sdk_example", "swift", """
                import Foundation
                import OpenTelemetryApi
                import OpenTelemetrySdk
                import OpenTelemetryProtocolExporterHttp

                final class StockTelemetry {
                    private enum Settings: Error { case invalidEndpoint }
                    private let traces: TracerProviderSdk
                    private let logs: LoggerProviderSdk
                    private let processor: SimpleLogRecordProcessor
                    private let metrics: MeterProviderSdk
                    private let calls: LongCounterSdk

                    init() throws {
                        let env = ProcessInfo.processInfo.environment
                        guard let endpoint = env["OTEL_EXPORTER_OTLP_ENDPOINT"], let url = URL(string: endpoint),
                              let service = env["OTEL_SERVICE_NAME"], env["OTEL_EXPORTER_OTLP_PROTOCOL"] == "http/protobuf"
                        else { throw Settings.invalidEndpoint }

                        func pairs(_ key: String) -> [(String, String)] {
                            (env[key] ?? "").split(separator: ",").compactMap { raw in
                                let fields = raw.split(separator: "=", maxSplits: 1)
                                guard fields.count == 2 else { return nil }
                                let value = String(fields[1])
                                return (String(fields[0]), value.removingPercentEncoding ?? value)
                            }
                        }
                        let headers = pairs("OTEL_EXPORTER_OTLP_HEADERS")
                        var attributes = ["service.name": AttributeValue.string(service)]
                        for (key, value) in pairs("OTEL_RESOURCE_ATTRIBUTES") { attributes[key] = .string(value) }
                        let resource = Resource(attributes: attributes)
                        let traceOut = OtlpHttpTraceExporter(endpoint: url.appendingPathComponent("v1/traces"), envVarHeaders: headers)
                        traces = TracerProviderBuilder().with(resource: resource)
                            .add(spanProcessor: SimpleSpanProcessor(spanExporter: traceOut)).build()
                        let logOut = OtlpHttpLogExporter(endpoint: url.appendingPathComponent("v1/logs"), envVarHeaders: headers)
                        processor = SimpleLogRecordProcessor(logRecordExporter: logOut)
                        logs = LoggerProviderBuilder().with(resource: resource).with(processors: [processor]).build()
                        let metricOut = OtlpHttpMetricExporter(endpoint: url.appendingPathComponent("v1/metrics"), envVarHeaders: headers)
                        let selector = InstrumentSelector.builder().setInstrument(name: "^hertzbeat_operation_calls$").build()
                        metrics = MeterProviderSdk.builder().setResource(resource: resource)
                            .registerView(selector: selector, view: View.builder().build())
                            .registerMetricReader(reader: PeriodicMetricReaderBuilder(exporter: metricOut).build()).build()
                        calls = metrics.get(name: "inventory").counterBuilder(name: "hertzbeat_operation_calls").build()
                    }

                    func reserveStock<T>(_ work: (String) throws -> T) rethrows -> T {
                        let span = traces.get(instrumentationName: "inventory").spanBuilder(spanName: "reserveStock").startSpan()
                        defer { span.end() }
                        calls.add(value: 1)
                        logs.get(instrumentationScopeName: "inventory").logRecordBuilder()
                            .setSpanContext(span.context).setTimestamp(Date()).setSeverity(.info)
                            .setBody(.string("Started reserveStock")).emit()
                        return try work(span.context.traceId.hexString)
                    }

                    func shutdown() {
                        traces.forceFlush()
                        _ = processor.forceFlush()
                        _ = metrics.forceFlush()
                        traces.shutdown()
                        _ = processor.shutdown()
                        _ = metrics.shutdown()
                    }
                }
                """));
        blocks.add(code("sdk_call", "swift", """
                // Once at startup
                let telemetry = try StockTelemetry()

                // Inside the request or worker
                telemetry.reserveStock { traceID in
                    print("trace-id " + traceID)
                    reserveStock()
                }

                // Once at shutdown, after requests finish
                telemetry.shutdown()
                """));
    }
}
