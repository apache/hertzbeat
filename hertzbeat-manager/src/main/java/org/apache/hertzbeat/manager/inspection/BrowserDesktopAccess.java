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

package org.apache.hertzbeat.manager.inspection;

import java.net.http.HttpClient;
import java.net.http.HttpResponse;
import java.net.http.WebSocket;
import java.util.concurrent.CompletableFuture;

/** Access to one authenticated browser desktop for the lifetime of its owning tab and session. */
public interface BrowserDesktopAccess {
    void check();

    HttpResponse<byte[]> read(String path, HttpClient client) throws Exception;

    CompletableFuture<WebSocket> connect(HttpClient client, WebSocket.Listener listener);

    boolean payloadSafe(byte[] payload);

    void keepalive();

    long keepaliveDelayMillis();

    void disconnected(WebSocket socket);

    void revoke();
}
