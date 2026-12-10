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

package org.apache.hertzbeat.collector.runtime.browser;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class BrowserRecordingProgressProtocolTest {
    @TempDir Path directory;

    @Test
    void validatesProgressWithoutStoppingOrWithholdingTheFrame() throws Exception {
        Files.writeString(directory.resolve("flow-worker.mjs"), """
                import {createInterface} from 'node:readline';
                for await(const line of createInterface({input:process.stdin})) {
                  const c=JSON.parse(line);
                  if(c.action==='take') {
                    process.stdout.write(JSON.stringify({kind:'workspace',id:c.id})+'\\n');
                    continue;
                  }
                  const step={type:'input',target:c.id==='private'?'Password':'Search',value:'fixture',locator:{kind:'label',name:c.id==='private'?'Password':'Search'}};
                  process.stdout.write(JSON.stringify({kind:'workspace',id:c.id,frame:{id:'frame',image:'YWJj',width:1,height:1,buttons:[]},
                    steps:c.id==='unsupported'?[]:[step],...(c.id==='unsupported'?{recordingError:'WORKSPACE_RECORDING_UNSUPPORTED'}:{})})+'\\n');
                }
                """);
        var properties = new BrowserRuntimeProperties();
        properties.setEnabled(true);
        properties.setHome(directory);
        properties.setArtifacts(directory.resolve("artifacts"));
        properties.setWorker(directory.resolve("worker.mjs"));
        properties.setNode("node");
        properties.setAdapter("deterministic-test");
        try (var process = new BrowserRuntimeRunner(properties).openFlow("http://127.0.0.1/", System.currentTimeMillis() + 10000)) {
            assertNull(process.workspace(new BrowserWorkspaceCommand("take", "take", null)).error());
            var progress = process.workspace(new BrowserWorkspaceCommand("ordinary", "frame", null));
            assertNull(progress.error());
            assertEquals("fixture", progress.steps().getFirst().value());
            assertNotNull(progress.frame());
            var unsupported = process.workspace(new BrowserWorkspaceCommand("unsupported", "frame", null));
            assertEquals("WORKSPACE_RECORDING_UNSUPPORTED", com.google.gson.JsonParser.parseString(
                    new com.google.gson.Gson().toJson(unsupported)).getAsJsonObject().get("recordingError").getAsString());
            assertNotNull(unsupported.frame());
            assertThrows(IllegalArgumentException.class, () -> process.workspace(new BrowserWorkspaceCommand("private", "frame", null)));
        }
    }
}
