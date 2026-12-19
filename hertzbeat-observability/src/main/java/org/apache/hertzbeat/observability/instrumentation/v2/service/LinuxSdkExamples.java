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

/** Small Linux applications. Each records a real file read inside the exported span. */
final class LinuxSdkExamples {

    private LinuxSdkExamples() {
    }

    static final String RUBY_SETUP = """
            gem install --no-document opentelemetry-sdk:1.14.0 opentelemetry-exporter-otlp:0.37.1 \\
              opentelemetry-logs-sdk:0.8.1 opentelemetry-exporter-otlp-logs:0.7.1 \\
              opentelemetry-metrics-sdk:0.23.0 opentelemetry-exporter-otlp-metrics:0.15.1
            """;

    static final String RUBY_EXAMPLE = """
            require 'opentelemetry/sdk'
            require 'opentelemetry/exporter/otlp'
            require 'opentelemetry-logs-sdk'
            require 'opentelemetry/exporter/otlp_logs'
            require 'opentelemetry-metrics-sdk'
            require 'opentelemetry/exporter/otlp_metrics'

            OpenTelemetry::SDK.configure
            tag = ENV.fetch('OTEL_SERVICE_NAME')
            tracer = OpenTelemetry.tracer_provider.tracer('checkout')
            logger = OpenTelemetry.logger_provider.logger(name: 'checkout')
            meter = OpenTelemetry.meter_provider.meter('checkout')
            size = meter.create_gauge('checkout_source_size')

            tracer.in_span("checkout-#{tag}") do |span|
              bytes = File.binread(__FILE__).bytesize
              size.record(bytes)
              logger.on_emit(timestamp: Time.now, severity_text: 'INFO', body: "read-#{tag} #{bytes} bytes")
              puts "trace-id #{span.context.hex_trace_id} bytes #{bytes}"
            end
            OpenTelemetry.meter_provider.force_flush
            OpenTelemetry.logger_provider.force_flush
            OpenTelemetry.tracer_provider.force_flush
            """;

    static final String RUST_SETUP = """
            [package]
            name = "checkout"
            version = "0.1.0"
            edition = "2024"
            [dependencies]
            opentelemetry = "=0.33.1"
            opentelemetry_sdk = "=0.33.1"
            opentelemetry-otlp = "=0.33.1"
            """;

    static final String RUST_EXAMPLE = """
            use opentelemetry::{
                logs::{LogRecord, Logger, LoggerProvider, Severity},
                metrics::MeterProvider, trace::{Span, Tracer, TracerProvider},
            };
            use opentelemetry_otlp::{LogExporter, MetricExporter, SpanExporter};
            use opentelemetry_sdk::{
                logs::SdkLoggerProvider, metrics::SdkMeterProvider, trace::SdkTracerProvider,
            };

            fn main() -> Result<(), Box<dyn std::error::Error>> {
                let tag = std::env::var("OTEL_SERVICE_NAME")?;
                let traces = SdkTracerProvider::builder()
                    .with_simple_exporter(SpanExporter::builder().with_http().build()?).build();
                let logs = SdkLoggerProvider::builder()
                    .with_simple_exporter(LogExporter::builder().with_http().build()?).build();
                let metrics = SdkMeterProvider::builder()
                    .with_periodic_exporter(MetricExporter::builder().with_http().build()?).build();
                let mut span = traces.tracer("checkout").start(format!("checkout-{tag}"));
                let cx = span.span_context();
                let size = std::fs::read("src/main.rs")?.len() as u64;
                println!("trace-id {} bytes {size}", cx.trace_id());

                metrics.meter("checkout").u64_gauge("checkout_source_size").build().record(size, &[]);
                let logger = logs.logger("checkout");
                let mut entry = logger.create_log_record();
                entry.set_body(format!("read-{tag} {size} bytes").into());
                entry.set_timestamp(std::time::SystemTime::now());
                entry.set_severity_number(Severity::Info);
                entry.set_trace_context(cx.trace_id(), cx.span_id(), Some(cx.trace_flags()));
                logger.emit(entry);
                span.end();
                logs.shutdown()?;
                traces.shutdown()?;
                metrics.shutdown()?;
                Ok(())
            }
            """;

    static final String ELIXIR_SETUP = """
            defmodule Checkout.MixProject do
              use Mix.Project
              def project do
                [
                  app: :checkout,
                  version: "0.1.0",
                  deps: [
                    {:opentelemetry_api, "1.5.1"},
                    {:opentelemetry, "1.7.0"},
                    {:opentelemetry_exporter, "1.11.0"}
                  ]
                ]
              end
              def application do
                [extra_applications: [:logger, :opentelemetry_exporter, :opentelemetry]]
              end
            end
            """;

    static final String ELIXIR_EXAMPLE = """
            require OpenTelemetry.Tracer, as: Tracer

            tag = System.fetch_env!("OTEL_SERVICE_NAME")
            Tracer.with_span "checkout-" <> tag do
              bytes = byte_size(File.read!(__ENV__.file))
              Tracer.set_attribute("file.size", bytes)
              trace = OpenTelemetry.Span.hex_trace_id(Tracer.current_span_ctx())
              IO.puts("trace-id #{trace} bytes #{bytes}")
            end
            :ok = :otel_tracer_provider.force_flush()
            # The batch processor exports asynchronously.
            Process.sleep(2000)
            """;

    static final String CPP_SETUP = """
            cmake_minimum_required(VERSION 3.20)
            project(checkout LANGUAGES CXX)
            find_package(opentelemetry-cpp 1.30.0 EXACT CONFIG REQUIRED COMPONENTS exporters_otlp_http)
            add_executable(checkout checkout.cc)
            target_compile_features(checkout PRIVATE cxx_std_17)
            target_link_libraries(checkout PRIVATE
                opentelemetry-cpp::otlp_http_exporter
                opentelemetry-cpp::otlp_http_metric_exporter
                opentelemetry-cpp::otlp_http_log_record_exporter)
            """;

    static final String CPP_EXAMPLE = """
            #include <chrono>
            #include <cstdlib>
            #include <fstream>
            #include <iostream>
            #include <string>
            #include <opentelemetry/exporters/otlp/otlp_http_exporter_factory.h>
            #include <opentelemetry/exporters/otlp/otlp_http_log_record_exporter_factory.h>
            #include <opentelemetry/exporters/otlp/otlp_http_metric_exporter_factory.h>
            #include <opentelemetry/sdk/logs/logger_provider.h>
            #include <opentelemetry/sdk/logs/logger_provider_factory.h>
            #include <opentelemetry/sdk/logs/simple_log_record_processor_factory.h>
            #include <opentelemetry/sdk/metrics/export/periodic_exporting_metric_reader_factory.h>
            #include <opentelemetry/sdk/metrics/export/periodic_exporting_metric_reader_options.h>
            #include <opentelemetry/sdk/metrics/meter_provider.h>
            #include <opentelemetry/sdk/metrics/meter_provider_factory.h>
            #include <opentelemetry/sdk/trace/simple_processor_factory.h>
            #include <opentelemetry/sdk/trace/tracer_provider.h>
            #include <opentelemetry/sdk/trace/tracer_provider_factory.h>

            namespace ot = opentelemetry;
            namespace otlp = ot::exporter::otlp;
            namespace sdk = ot::sdk;

            int main() {
                auto *service = std::getenv("OTEL_SERVICE_NAME");
                if (!service) return 1;
                const std::string tag(service);
                auto traces = sdk::trace::TracerProviderFactory::Create(
                    sdk::trace::SimpleSpanProcessorFactory::Create(otlp::OtlpHttpExporterFactory::Create()));
                auto logs = sdk::logs::LoggerProviderFactory::Create(
                    sdk::logs::SimpleLogRecordProcessorFactory::Create(otlp::OtlpHttpLogRecordExporterFactory::Create()));
                auto metrics = sdk::metrics::MeterProviderFactory::Create();
                sdk::metrics::PeriodicExportingMetricReaderOptions opts;
                metrics->AddMetricReader(sdk::metrics::PeriodicExportingMetricReaderFactory::Create(
                    otlp::OtlpHttpMetricExporterFactory::Create(), opts));

                auto span = traces->GetTracer("checkout")->StartSpan("checkout-" + tag);
                std::ifstream source("checkout.cc", std::ios::binary);
                if (!source) return 1;
                const std::string data((std::istreambuf_iterator<char>(source)), {});
                auto cx = span->GetContext();
                char id[32];
                cx.trace_id().ToLowerBase16(id);
                std::cout << "trace-id " << std::string(id, sizeof(id)) << " bytes " << data.size() << std::endl;

                auto logger = logs->GetLogger("checkout", "checkout");
                auto entry = logger->CreateLogRecord();
                entry->SetTraceId(cx.trace_id());
                entry->SetSpanId(cx.span_id());
                entry->SetTimestamp(std::chrono::system_clock::now());
                entry->SetSeverity(ot::logs::Severity::kInfo);
                const std::string line = "read-" + tag + " " + std::to_string(data.size()) + " bytes";
                entry->SetBody(ot::nostd::string_view(line));
                logger->EmitLogRecord(std::move(entry));
                auto count = metrics->GetMeter("checkout")->CreateInt64UpDownCounter("checkout_source_size");
                count->Add(data.size());
                span->End();
                bool ok = metrics->ForceFlush() && logs->ForceFlush() && traces->ForceFlush();
                return ok ? 0 : 1;
            }
            """;

    static final String SWIFT_SETUP = """
            // swift-tools-version: 6.2
            import PackageDescription

            let package = Package(
                name: "checkout",
                dependencies: [
                    .package(url: "https://github.com/open-telemetry/opentelemetry-swift.git", exact: "2.6.0"),
                    .package(url: "https://github.com/open-telemetry/opentelemetry-swift-core.git", exact: "2.6.0")
                ],
                targets: [
                    .executableTarget(name: "checkout", dependencies: [
                        .product(name: "OpenTelemetryApi", package: "opentelemetry-swift-core"),
                        .product(name: "OpenTelemetrySdk", package: "opentelemetry-swift-core"),
                        .product(name: "OpenTelemetryProtocolExporterHTTP", package: "opentelemetry-swift")
                    ])
                ]
            )
            """;

    static final String SWIFT_EXAMPLE = """
            import Foundation
            import OpenTelemetryApi
            import OpenTelemetrySdk
            import OpenTelemetryProtocolExporterHttp

            let env = ProcessInfo.processInfo.environment
            guard let endpoint = env["OTEL_EXPORTER_OTLP_ENDPOINT"], let url = URL(string: endpoint),
                  let service = env["OTEL_SERVICE_NAME"], env["OTEL_EXPORTER_OTLP_PROTOCOL"] == "http/protobuf"
            else { fatalError("Export the wizard settings before running checkout") }

            func pairs(_ key: String) -> [(String, String)] {
                (env[key] ?? "").split(separator: ",").compactMap { raw in
                    let fields = raw.split(separator: "=", maxSplits: 1)
                    guard fields.count == 2 else { return nil }
                    let value = String(fields[1])
                    return (String(fields[0]), value.removingPercentEncoding ?? value)
                }
            }
            let headers = %s
            var attributes = ["service.name": AttributeValue.string(service)]
            for (key, value) in pairs("OTEL_RESOURCE_ATTRIBUTES") { attributes[key] = .string(value) }
            let resource = Resource(attributes: attributes)
            let traceOut = OtlpHttpTraceExporter(endpoint: url.appendingPathComponent("v1/traces"), envVarHeaders: headers)
            let traces = TracerProviderBuilder().with(resource: resource)
                .add(spanProcessor: SimpleSpanProcessor(spanExporter: traceOut)).build()
            let logOut = OtlpHttpLogExporter(endpoint: url.appendingPathComponent("v1/logs"), envVarHeaders: headers)
            let processor = SimpleLogRecordProcessor(logRecordExporter: logOut)
            let logs = LoggerProviderBuilder().with(resource: resource).with(processors: [processor]).build()
            let metricOut = OtlpHttpMetricExporter(endpoint: url.appendingPathComponent("v1/metrics"), envVarHeaders: headers)
            let reader = PeriodicMetricReaderBuilder(exporter: metricOut).build()
            let metrics = MeterProviderSdk.builder().setResource(resource: resource)
                .registerView(selector: InstrumentSelector.builder().setInstrument(name: ".*").build(), view: View.builder().build())
                .registerMetricReader(reader: reader).build()

            let span = traces.get(instrumentationName: "checkout").spanBuilder(spanName: "checkout-" + service).startSpan()
            let source = URL(fileURLWithPath: "Sources/checkout/main.swift")
            let bytes = try Data(contentsOf: source).count
            print("trace-id " + span.context.traceId.hexString, "bytes", bytes)
            logs.get(instrumentationScopeName: "checkout").logRecordBuilder()
                .setSpanContext(span.context).setTimestamp(Date()).setSeverity(.info)
                .setBody(.string("read-\\(service) \\(bytes) bytes")).emit()
            let meter = metrics.get(name: "checkout")
            let gauge = meter.gaugeBuilder(name: "checkout_source_size").build()
            gauge.record(value: Double(bytes), attributes: [:])
            span.end()
            traces.forceFlush()
            _ = processor.forceFlush()
            _ = metrics.forceFlush()
            traces.shutdown()
            _ = processor.shutdown()
            _ = metrics.shutdown()
            """;
}
