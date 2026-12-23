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

package org.apache.hertzbeat.collector.collect;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Local server for collector tests. It accepts one connection, sends the greeting, answers one client line per
 * scripted reply, and then stays silent with the connection open until the client closes it.
 */
public final class ScriptedServer implements AutoCloseable {

    /** Replaced in a reply by the first word of the client line, which is the command tag in IMAP. */
    public static final String TAG = "<tag>";

    private final ServerSocket serverSocket;
    private final CountDownLatch clientClosed = new CountDownLatch(1);
    private volatile Socket client;

    /**
     * Start the server on a free local port.
     *
     * @param greeting line sent on connect, or null to stay silent from the start
     * @param replies  one reply for each line received from the client
     */
    public ScriptedServer(String greeting, String... replies) throws IOException {
        serverSocket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
        Thread.ofVirtual().start(() -> serve(greeting, replies));
    }

    public String host() {
        return serverSocket.getInetAddress().getHostAddress();
    }

    public String port() {
        return String.valueOf(serverSocket.getLocalPort());
    }

    public boolean awaitClientClosed() throws InterruptedException {
        return clientClosed.await(2, TimeUnit.SECONDS);
    }

    private void serve(String greeting, String... replies) {
        try (Socket socket = serverSocket.accept()) {
            client = socket;
            BufferedReader reader = new BufferedReader(
                    new InputStreamReader(socket.getInputStream(), StandardCharsets.ISO_8859_1));
            OutputStream output = socket.getOutputStream();
            if (greeting != null) {
                send(output, greeting);
            }
            for (String reply : replies) {
                String line = reader.readLine();
                if (line == null) {
                    break;
                }
                send(output, reply.replace(TAG, line.split(" ", 2)[0]));
            }
            while (reader.read() != -1) {
                // stay silent until the client closes the connection
            }
            clientClosed.countDown();
        } catch (IOException ignored) {
            // the test closed the server, or the client reset the connection
        }
    }

    private static void send(OutputStream output, String line) throws IOException {
        output.write((line + "\r\n").getBytes(StandardCharsets.ISO_8859_1));
        output.flush();
    }

    @Override
    public void close() throws IOException {
        serverSocket.close();
        if (client != null) {
            client.close();
        }
    }
}
