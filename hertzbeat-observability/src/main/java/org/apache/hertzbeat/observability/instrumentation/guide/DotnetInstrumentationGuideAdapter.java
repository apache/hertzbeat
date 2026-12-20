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
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.Language;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationCatalogV2.RecipeOption;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;
import org.apache.hertzbeat.observability.instrumentation.v2.guide.InstrumentationSourceGuideV2Registry.GuideContext;
import org.springframework.stereotype.Component;

/** Official OpenTelemetry .NET Automatic Instrumentation guidance. */
@Component
public class DotnetInstrumentationGuideAdapter implements InstrumentationGuideAdapter {

    @Override
    public Language language() {
        return Language.DOTNET;
    }

    @Override
    public List<GuideBlock> render(RecipeOption recipe, GuideContext context, GuideBlock exporter) {
        String version = recipe.components().getFirst().version();
        String instrument = ". \"$HOME/.otel-dotnet-auto/instrument.sh\"";
        String start = instrument + "\ndotnet " + context.entrypoint("Application.dll");
        return List.of(
                INSTALL.command("install_command", install(version)),
                exporter,
                START.command("start_command", start),
                START.startup(context.settingsDirectory(exporter), instrument),
                CONTAINER.note(recipe, "container_config"),
                DISABLE.note(recipe, "disable_command"));
    }

    private String install(String version) {
        return """
                (
                  set -eu
                  getconf GNU_LIBC_VERSION
                  case "$(uname -m)" in
                    aarch64)
                      cpu=arm64
                      hash=31086426122fb3dfb91a221d8e7037f6553c4b0f98d8fd977064dabf31704b23 ;;
                    x86_64)
                      cpu=x64
                      hash=95870d686a49da43bee01ec5981d5e608957b1a49bf479e40b257705fcbd301d ;;
                    *) uname -m >&2; exit 1 ;;
                  esac
                  dest="$HOME/.otel-dotnet-auto"
                  if test -e "$dest"; then
                    echo "Check the existing installation at $dest" >&2
                    test -r "$dest/instrument.sh" && test "$(head -n 1 "$dest/VERSION")" = '%1$s' || exit 1
                    exit 0
                  fi
                  work=$(mktemp -d "$HOME/.otel-install.XXXXXXXX")
                  trap 'rm -rf -- "$work"' EXIT
                  curl -fsSL "https://github.com/open-telemetry/opentelemetry-dotnet-instrumentation/releases/download/v%1$s/opentelemetry-dotnet-instrumentation-linux-glibc-$cpu.zip" -o "$work/agent.zip"
                  echo "$hash  $work/agent.zip" | sha256sum -c -
                  python3 -m zipfile -e "$work/agent.zip" "$work/agent"
                  test -r "$work/agent/instrument.sh"
                  test "$(head -n 1 "$work/agent/VERSION")" = '%1$s'
                  mv -T "$work/agent" "$dest"
                )""".formatted(version);
    }
}
