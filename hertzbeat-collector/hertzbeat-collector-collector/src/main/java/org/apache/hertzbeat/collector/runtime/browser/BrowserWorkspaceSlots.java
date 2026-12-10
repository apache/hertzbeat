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

import java.io.IOException;
import java.util.concurrent.Semaphore;

/** Reserves a native workspace from process creation through confirmed descendant cleanup. */
final class BrowserWorkspaceSlots {
    private final Semaphore slots;

    BrowserWorkspaceSlots(int limit) {
        if (limit < 1 || limit > 8) throw new IllegalArgumentException("INVALID_BROWSER_WORKSPACE_LIMIT");
        slots = new Semaphore(limit);
    }

    Process start(ProcessBuilder builder, String busyCode) throws IOException {
        if (!slots.tryAcquire()) throw new IllegalArgumentException(busyCode);
        try {
            return builder.start();
        } catch (IOException | RuntimeException failure) {
            slots.release();
            throw failure;
        }
    }

    void release() { slots.release(); }
}
