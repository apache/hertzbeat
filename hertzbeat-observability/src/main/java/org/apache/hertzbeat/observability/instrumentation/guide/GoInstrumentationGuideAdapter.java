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

package org.apache.hertzbeat.observability.instrumentation.guide;

import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.CONTAINER;
import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.DISABLE;
import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.INSTALL;
import static org.apache.hertzbeat.observability.instrumentation.guide.ApplicationGuideStep.START;

import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Method;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationIntakeProfileV2.Authentication;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.stereotype.Component;

/** Stable Go SDK guidance plus explicitly preview/WIP eBPF guidance. */
@Component
public class GoInstrumentationGuideAdapter implements InstrumentationGuideAdapter {

    @Override
    public Language language() {
        return Language.GO;
    }

    @Override
    public List<GuideBlock> render(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        return recipe.method() == Method.EBPF ? ebpf(recipe, context, exporter) : sdk(recipe, context, exporter);
    }

    private List<GuideBlock> sdk(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        var component = recipe.components().getFirst();
        String version = component.version();
        String metricVersion = component.dependencyVersion("go.opentelemetry.io/otel/sdk/metric");
        String logVersion = component.dependencyVersion("go.opentelemetry.io/otel/sdk/log");
        String autoexportVersion = component.dependencyVersion("go.opentelemetry.io/contrib/exporters/autoexport");
        String install = "go get go.opentelemetry.io/otel@v" + version + " "
                + "go.opentelemetry.io/otel/sdk@v" + version + " "
                + "go.opentelemetry.io/otel/sdk/metric@v" + metricVersion + " "
                + "go.opentelemetry.io/otel/sdk/log@v" + logVersion + " "
                + "go.opentelemetry.io/contrib/exporters/autoexport@v" + autoexportVersion;
        if (context.setup() != null && context.setup().launch() != null
                && Set.of("integrate", "docker", "compose").contains(context.setup().launch().mode())) {
            return List.of(INSTALL.command("install_command", install),
                    START.code("sdk_initialization", "go", "package main\n\n" + sdkInitialization(true) + operation()),
                    START.code("application_startup", "go", "defer startTelemetry()()"));
        }
        return List.of(
                INSTALL.command("install_command", install),
                exporter,
                START.code("sdk_initialization", "go", sdkInitialization(false)),
                START.code("application_startup", "go", sdkStartup()),
                START.command("start_command", context.host() ? "go run ./cmd/application" : "/application"),
                START.startup(context.settingsDirectory(exporter), ""),
                CONTAINER.code("container_config", "dockerfile", "RUN go build -o /application ./cmd/application"),
                DISABLE.note(recipe, "disable_command"));
    }

    private String sdkInitialization(boolean project) {
        String extraImports = project ? """
                    "runtime"
                    "strings"
                    "time"
                    "go.opentelemetry.io/otel/attribute"
                    otellog "go.opentelemetry.io/otel/log"
                """ : "";
        return """
                import (
                    "context"
                    "errors"
                    "log"

                %s    "go.opentelemetry.io/contrib/exporters/autoexport"
                    "go.opentelemetry.io/otel"
                    sdklog "go.opentelemetry.io/otel/sdk/log"
                    sdkmetric "go.opentelemetry.io/otel/sdk/metric"
                    sdktrace "go.opentelemetry.io/otel/sdk/trace"
                )

                func setupOpenTelemetry(ctx context.Context) (func(context.Context) error, error) {
                    spanExporter, err := autoexport.NewSpanExporter(ctx)
                    if err != nil {
                        return nil, err
                    }
                    tracerProvider := sdktrace.NewTracerProvider(sdktrace.WithBatcher(spanExporter))

                    metricReader, err := autoexport.NewMetricReader(ctx)
                    if err != nil {
                        _ = tracerProvider.Shutdown(ctx)
                        return nil, err
                    }
                    meterProvider := sdkmetric.NewMeterProvider(sdkmetric.WithReader(metricReader))

                    logExporter, err := autoexport.NewLogExporter(ctx)
                    if err != nil {
                        _ = meterProvider.Shutdown(ctx)
                        _ = tracerProvider.Shutdown(ctx)
                        return nil, err
                    }
                    loggerProvider := sdklog.NewLoggerProvider(sdklog.WithProcessor(sdklog.NewBatchProcessor(logExporter)))

                    otel.SetTracerProvider(tracerProvider)
                    otel.SetMeterProvider(meterProvider)
                    otel.SetLoggerProvider(loggerProvider)
                    return func(ctx context.Context) error {
                        return errors.Join(
                            loggerProvider.Shutdown(ctx),
                            meterProvider.Shutdown(ctx),
                            tracerProvider.Shutdown(ctx),
                        )
                    }, nil
                }
                """.formatted(extraImports);
    }

    private String operation() {
        return """

                func startTelemetry() func() {
                    shutdown, err := setupOpenTelemetry(context.Background())
                    if err != nil {
                        log.Printf("OpenTelemetry setup failed: %v", err)
                        return func() {}
                    }
                    return func() {
                        ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
                        defer cancel()
                        if err := shutdown(ctx); err != nil {
                            log.Printf("OpenTelemetry shutdown failed: %v", err)
                        }
                    }
                }

                func observeOperation() func() {
                    name := "operation"
                    if pc, _, _, ok := runtime.Caller(1); ok {
                        if fn := runtime.FuncForPC(pc); fn != nil {
                            full := fn.Name()
                            name = full[strings.LastIndexByte(full, '.')+1:]
                        }
                    }
                    ctx, span := otel.Tracer("application").Start(context.Background(), name)
                    calls, err := otel.Meter("application").Int64Counter("hertzbeat_operation_calls")
                    if err == nil {
                        calls.Add(ctx, 1)
                    }
                    var record otellog.Record
                    record.SetTimestamp(time.Now())
                    record.SetSeverity(otellog.SeverityInfo)
                    record.SetBody(attribute.StringValue("Started " + name))
                    otel.Logger("application").Emit(ctx, record)
                    return func() { span.End() }
                }
                """;
    }

    private String sdkStartup() {
        return """
                shutdown, err := setupOpenTelemetry(context.Background())
                if err != nil {
                    log.Fatal(err)
                }
                defer func() {
                    if err := shutdown(context.Background()); err != nil {
                        log.Printf("OpenTelemetry shutdown failed: %v", err)
                    }
                }()
                """;
    }

    private List<GuideBlock> ebpf(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        String version = recipe.components().getFirst().version();
        String install = "git clone --branch v" + version
                + " --depth 1 https://github.com/open-telemetry/opentelemetry-go-instrumentation.git\n"
                + "cd opentelemetry-go-instrumentation && make build";
        String authorizationEnvironment = context.authentication() == Authentication.NONE
                ? ""
                : ",OTEL_EXPORTER_OTLP_HEADERS";
        String start = "export OTEL_GO_AUTO_TARGET_EXE=" + context.setup().entrypoint() + "\n"
                + "if [ \"$(id -u)\" = 0 ]; then\n"
                + "  ./otel-go-instrumentation\n"
                + "else\n"
                + "  sudo --preserve-env=OTEL_SERVICE_NAME,OTEL_RESOURCE_ATTRIBUTES,"
                + "OTEL_EXPORTER_OTLP_ENDPOINT,OTEL_EXPORTER_OTLP_PROTOCOL"
                + authorizationEnvironment + ",OTEL_TRACES_EXPORTER,OTEL_GO_AUTO_TARGET_EXE"
                + " ./otel-go-instrumentation\n"
                + "fi";
        return List.of(
                INSTALL.command("preview_install_command", "# Preview/WIP\n" + install),
                exporter,
                START.command("preview_start_command", "# Preview/WIP\n" + start),
                CONTAINER.note(recipe, "preview_container_config"),
                DISABLE.note(recipe, "preview_disable_command"));
    }
}
