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

/** Sanitized status of one typed inspection step. */
public record BrowserStepResult(int index, String type, String status, long durationMs, String failureKind, String extractedText, BrowserLoginEvidence evidence) {

    public BrowserStepResult(int index, String type, String status, long durationMs, String failureKind, String extractedText) {
        this(index, type, status, durationMs, failureKind, extractedText, null);
    }

    public BrowserStepResult(int index, String type, String status, long durationMs, String failureKind) {
        this(index, type, status, durationMs, failureKind, null);
    }
}
