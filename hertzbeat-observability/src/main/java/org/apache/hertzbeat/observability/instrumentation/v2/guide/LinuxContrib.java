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

package org.apache.hertzbeat.observability.instrumentation.v2.guide;

import java.util.List;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ArtifactVerification;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.ComponentVersionPolicy;
import org.apache.hertzbeat.observability.instrumentation.api.InstrumentationApiContract.OfficialComponent;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.BlockType;
import org.apache.hertzbeat.observability.instrumentation.v2.api.InstrumentationGuideV2.GuideBlock;

/** A private user installation for the standalone Collector and external log senders. */
public final class LinuxContrib {

    private static final String VERSION = "0.167.0";
    private static final String RELEASES = "https://github.com/open-telemetry/opentelemetry-collector-releases/releases/";
    private static final String SOURCE = RELEASES + "tag/v" + VERSION;
    private static final String LOCATION = "instrumentation.location.otel_collector";
    private static final ArtifactVerification ARM = archive("arm64",
            "2d5c09d39b8bfb3d5d86c6d5646388ffbd59c08262129e1efa0e24a969ee14ad");
    private static final ArtifactVerification AMD = archive("amd64",
            "d18d46290e760f6bdd3bed1a5d867e3431609532f429976d70082f37418872b8");

    private static final LinuxArchives ARCHIVES = new LinuxArchives(ARM, AMD);

    private LinuxContrib() {
    }

    private static ArtifactVerification archive(String arch, String sha256) {
        String name = "otelcol-contrib_" + VERSION + "_linux_" + arch + ".tar.gz";
        return new ArtifactVerification(name, RELEASES + "download/v" + VERSION + "/" + name,
                "sha256", sha256, SOURCE);
    }

    public static OfficialComponent component() {
        return new OfficialComponent("OpenTelemetry Collector Contrib", SOURCE, VERSION,
                ComponentVersionPolicy.PINNED, "Apache-2.0", LOCATION, true, false, List.of(),
                ARCHIVES.artifacts());
    }

    static GuideBlock install() {
        String program = """
                (
                  set -eu
                  umask 077
                %s
                  mkdir -p .hertzbeat-contrib
                  cd .hertzbeat-contrib
                  tmp=$(mktemp -d ./download.XXXXXXXX)
                  trap 'rm -rf "$tmp"' EXIT
                  curl -fLsS --retry 3 -o "$tmp/contrib.tar.gz" "$url"
                  echo "$sum  $tmp/contrib.tar.gz" | sha256sum -c -
                  tar -xzOf "$tmp/contrib.tar.gz" otelcol-contrib > "$tmp/otelcol-contrib"
                  chmod 700 "$tmp/otelcol-contrib"
                  "$tmp/otelcol-contrib" --version
                  mv "$tmp/otelcol-contrib" ./otelcol-contrib
                )
                """.formatted(ARCHIVES.select());
        return new GuideBlock("install_contrib", BlockType.DOWNLOAD, "instrumentation.v2.block.install_contrib",
                null, LOCATION, "bash", program, SOURCE, List.of());
    }
}
