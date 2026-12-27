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
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;

/** Attach a scoped operation to an existing executable without replacing its entry point. */
final class CppProjectGuide {
    private static final String CMAKE = "cmake -S . -B %1$s -G Ninja -DCMAKE_PREFIX_PATH=\"$HOME/.local/opentelemetry-cpp-1.30.0\""
            + " && cmake --build %1$s";
    static final String BUILD_SAMPLE = CMAKE.formatted("build");

    private static final String LINK = """
            find_package(opentelemetry-cpp 1.30.0 EXACT CONFIG REQUIRED COMPONENTS exporters_otlp_http)
            add_library(%1$s_hertzbeat_otel INTERFACE)
            target_compile_features(%1$s_hertzbeat_otel INTERFACE cxx_std_17)
            target_include_directories(%1$s_hertzbeat_otel INTERFACE "${CMAKE_CURRENT_SOURCE_DIR}")
            target_link_libraries(%1$s_hertzbeat_otel INTERFACE
                opentelemetry-cpp::otlp_http_exporter
                opentelemetry-cpp::otlp_http_metric_exporter
                opentelemetry-cpp::otlp_http_log_record_exporter)
            target_link_libraries(%1$s PRIVATE %1$s_hertzbeat_otel)
            # target_link_libraries(stock PRIVATE %1$s_hertzbeat_otel)
            """;
    private static final String HEADER = """
            #pragma once
            #include <chrono>
            #include <memory>
            #include <string>
            #include <utility>
            #include <opentelemetry/exporters/otlp/otlp_http_exporter_factory.h>
            #include <opentelemetry/exporters/otlp/otlp_http_log_record_exporter_factory.h>
            #include <opentelemetry/exporters/otlp/otlp_http_metric_exporter_factory.h>
            #include <opentelemetry/sdk/logs/batch_log_record_processor_factory.h>
            #include <opentelemetry/sdk/logs/logger_provider.h>
            #include <opentelemetry/sdk/logs/logger_provider_factory.h>
            #include <opentelemetry/sdk/metrics/export/periodic_exporting_metric_reader_factory.h>
            #include <opentelemetry/sdk/metrics/export/periodic_exporting_metric_reader_options.h>
            #include <opentelemetry/sdk/metrics/meter_provider.h>
            #include <opentelemetry/sdk/metrics/meter_provider_factory.h>
            #include <opentelemetry/sdk/trace/batch_span_processor_factory.h>
            #include <opentelemetry/sdk/trace/tracer_provider.h>
            #include <opentelemetry/sdk/trace/tracer_provider_factory.h>
            #include <opentelemetry/trace/scope.h>

            namespace hertzbeat_otel {
            namespace ot = opentelemetry;
            namespace otlp = ot::exporter::otlp;
            namespace sdk = ot::sdk;

            class Runtime {
            public:
                static Runtime& get() {
                    static Runtime telemetry;
                    return telemetry;
                }

                auto start(const char* name) {
                    auto span = traces->GetTracer("business")->StartSpan(name);
                    auto context = span->GetContext();
                    auto logger = logs->GetLogger("business", "business");
                    auto entry = logger->CreateLogRecord();
                    entry->SetTraceId(context.trace_id());
                    entry->SetSpanId(context.span_id());
                    entry->SetTimestamp(std::chrono::system_clock::now());
                    entry->SetSeverity(ot::logs::Severity::kInfo);
                    std::string message = std::string("Started ") + name;
                    entry->SetBody(ot::nostd::string_view(message));
                    logger->EmitLogRecord(std::move(entry));
                    static auto calls = metrics->GetMeter("business")->CreateUInt64Counter("hertzbeat_operation_calls");
                    calls->Add(1);
                    return span;
                }

            private:
                Runtime()
                    : traces(sdk::trace::TracerProviderFactory::Create(
                          sdk::trace::BatchSpanProcessorFactory::Create(otlp::OtlpHttpExporterFactory::Create(), {}))),
                      logs(sdk::logs::LoggerProviderFactory::Create(
                          sdk::logs::BatchLogRecordProcessorFactory::Create(otlp::OtlpHttpLogRecordExporterFactory::Create(), {}))),
                      metrics(sdk::metrics::MeterProviderFactory::Create()) {
                    sdk::metrics::PeriodicExportingMetricReaderOptions options;
                    options.export_interval_millis = std::chrono::seconds(10);
                    options.export_timeout_millis = std::chrono::seconds(5);
                    metrics->AddMetricReader(sdk::metrics::PeriodicExportingMetricReaderFactory::Create(
                        otlp::OtlpHttpMetricExporterFactory::Create(), options));
                }

                ~Runtime() {
                    traces->ForceFlush();
                    logs->ForceFlush();
                    metrics->ForceFlush();
                }

                std::unique_ptr<sdk::trace::TracerProvider> traces;
                std::unique_ptr<sdk::logs::LoggerProvider> logs;
                std::unique_ptr<sdk::metrics::MeterProvider> metrics;
            };

            class Operation {
            public:
                explicit Operation(const char* name) : span(Runtime::get().start(name)), scope(span) {}
                ~Operation() { span->End(); }
                Operation(const Operation&) = delete;
                Operation& operator=(const Operation&) = delete;

            private:
                ot::nostd::shared_ptr<ot::trace::Span> span;
                ot::trace::Scope scope;
            };
            } // namespace hertzbeat_otel
            """;

    private CppProjectGuide() {
    }

    static GuideBlock install() {
        return LaunchGuide.command("cpp_install", LinuxApplicationExamples.read("install-cpp.sh"));
    }

    static List<GuideBlock> blocks(String target, GuideBlock source, GuideBlock exporter, GuideBlock check) {
        return List.of(source, install(),
                LaunchGuide.code("cpp_link", "cmake", LINK.formatted(target), LaunchGuide.HOST),
                LaunchGuide.code("cpp_header", "cpp", HEADER, LaunchGuide.HOST),
                LaunchGuide.code("cpp_include", "cpp", "#include \"hertzbeat_otel.hpp\"", LaunchGuide.HOST),
                LaunchGuide.code("cpp_operation", "cpp", "hertzbeat_otel::Operation hb_operation{__func__};", LaunchGuide.HOST),
                LaunchGuide.command("cpp_build", CMAKE.formatted("build-hertzbeat") + " --target " + target),
                exporter, check);
    }
}
