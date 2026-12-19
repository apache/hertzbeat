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

/** Select a verified archive on the sending host, independently of the browser machine. */
public record LinuxArchives(ArtifactVerification arm64, ArtifactVerification amd64) {

    public List<ArtifactVerification> artifacts() {
        return List.of(arm64, amd64);
    }

    String select() {
        return "  case \"$(uname -s)-$(uname -m)\" in\n"
                + branch("aarch64", arm64) + branch("x86_64", amd64)
                + "    *) echo 'Unsupported Linux architecture' >&2; exit 1 ;;\n  esac";
    }

    private static String branch(String machine, ArtifactVerification archive) {
        return "    Linux-" + machine + ")\n      url=" + archive.downloadUrl()
                + "\n      sum=" + archive.digest() + "\n      ;;\n";
    }
}
