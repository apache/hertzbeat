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

package org.apache.hertzbeat.manager.inspection.runtime;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonNull;
import com.google.gson.JsonPrimitive;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.StringReader;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** One Graphon graph process per root run. It dispatches typed host actions, never user code. */
public final class GraphonProcessDriver {

    private static final Gson GSON = new Gson();
    private static final int MAX_FRAME_BYTES = 1_048_576;
    private static final Set<String> ACTIONS = Set.of("language", "detection", "report", "save", "mail", "readCheck",
            "browserOpen", "browserLogin", "browserReady", "browserCheck", "browserClose");
    private static final Set<String> STATUSES = Set.of("SUCCEEDED", "FAILED", "CANCELLED", "TIMED_OUT", "UNKNOWN");
    private final Configuration configuration;

    public GraphonProcessDriver(Configuration configuration) {
        this.configuration = configuration;
    }

    public Result execute(String runId, JsonObject snapshot, JsonObject inputs, Duration timeout,
                          ActionHandler actions, Consumer<JsonObject> events, BooleanSupplier cancelled) {
        if (runId == null || !runId.matches("[A-Za-z0-9_-]{1,128}") || timeout.toMillis() < 100
                || timeout.toMillis() > 3_600_000) {
            throw new IllegalArgumentException("INVALID_GRAPH_REQUEST");
        }
        String nonce = UUID.randomUUID().toString();
        long deadline = System.nanoTime() + timeout.toNanos();
        Process process = null;
        Path home = null;
        Result outcome = failure("UNKNOWN", "WORKER_NOT_STARTED");
        Set<ProcessHandle> descendants = new HashSet<>();
        boolean trackingComplete = true;
        ExecutorService tasks = Executors.newVirtualThreadPerTaskExecutor();
        try {
            home = Files.createTempDirectory("hertzbeat-graphon-");
            ProcessBuilder builder = new ProcessBuilder(configuration.python().toString(), "-B", configuration.worker().toString());
            builder.directory(home.toFile());
            builder.environment().clear();
            builder.environment().put("PATH", configuration.python().getParent() + ":/usr/bin:/bin");
            builder.environment().put("PYTHONPATH", configuration.pythonPath());
            builder.environment().put("PYTHONDONTWRITEBYTECODE", "1");
            builder.environment().put("HOME", home.toString());
            builder.environment().put("TMPDIR", home.toString());
            process = builder.start();
            Process running = process;
            ArrayBlockingQueue<Incoming> received = new ArrayBlockingQueue<>(256);
            tasks.submit(() -> readOutput(running.getInputStream(), received));
            // Never place Python/SDK exception text or node inputs in the ordinary application log.
            tasks.submit(() -> drain(running.getErrorStream()));
            JsonObject request = envelope(runId, nonce, "execute");
            request.add("snapshot", snapshot);
            request.add("inputs", inputs);
            request.addProperty("timeoutMs", timeout.toMillis());
            writeBounded(tasks, running, request, deadline, cancelled);
            long expectedSequence = 1;
            Set<String> actionRequests = new HashSet<>();
            var invocations = new GraphonInvocationRegistry(snapshot);
            var pending = new java.util.LinkedHashMap<String, Future<ActionResult>>();
            while (true) {
                trackingComplete = observeDescendants(running, descendants) && trackingComplete;
                checkDeadline(deadline, cancelled);
                for (var iterator = pending.entrySet().iterator(); iterator.hasNext();) {
                    var entry = iterator.next();
                    if (!entry.getValue().isDone()) continue;
                    ActionResult result = entry.getValue().get();
                    JsonObject reply = envelope(runId, nonce, "actionResult");
                    reply.addProperty("requestId", entry.getKey());
                    reply.addProperty("success", result.success());
                    reply.add("outputs", result.outputs());
                    reply.addProperty("errorCode", safeCode(result.errorCode(), "HOST_ACTION_FAILED"));
                    writeBounded(tasks, running, reply, deadline, cancelled);
                    iterator.remove();
                }
                Incoming incoming = received.poll(25, TimeUnit.MILLISECONDS);
                if (incoming == null) continue;
                if (incoming.error() != null) throw new DriverFailure(incoming.error());
                JsonObject frame = incoming.frame();
                verify(frame, runId, nonce, expectedSequence++);
                String type = text(frame, "type");
                if ("invocation".equals(type)) {
                    invocations.observe(frame);
                    actions.invocation(frame.deepCopy());
                } else if ("event".equals(type)) {
                    try {
                        events.accept(frame.deepCopy());
                    } catch (RuntimeException unavailable) {
                        throw new DriverFailure("EVENT_PERSISTENCE_FAILED");
                    }
                } else if ("action".equals(type)) {
                    String requestId = text(frame, "requestId");
                    if (!ACTIONS.contains(text(frame, "action")) || !requestId.matches("[a-f0-9]{32}")
                            || !actionRequests.add(requestId) || actionRequests.size() > 512) {
                        throw new DriverFailure("INVALID_HOST_ACTION");
                    }
                    verifyAction(frame, snapshot);
                    invocations.verifyAction(frame);
                    if (pending.size() >= 4) throw new DriverFailure("HOST_CONCURRENCY_LIMIT");
                    pending.put(requestId, tasks.submit(() -> actions.execute(frame.deepCopy(),
                            () -> cancelled.getAsBoolean() || System.nanoTime() >= deadline)));
                } else if ("result".equals(type)) {
                    if (!pending.isEmpty()) throw new DriverFailure("RESULT_BEFORE_ACTION_COMPLETION");
                    String status = text(frame, "status");
                    if (!STATUSES.contains(status) || !frame.has("outputs") || !frame.get("outputs").isJsonObject()) {
                        throw new DriverFailure("INVALID_GRAPH_RESULT");
                    }
                    outcome = new Result(status, safeCode(text(frame, "errorCode"), null), frame.getAsJsonObject("outputs").deepCopy(), false, running.pid());
                    running.getOutputStream().close();
                    if (running.waitFor(1, TimeUnit.SECONDS) && running.exitValue() != 0 && "SUCCEEDED".equals(status)) {
                        outcome = new Result(status, "WORKER_EXIT_FAILURE", outcome.outputs(), false, running.pid());
                    }
                    // A final business result remains known if the worker needs forced cleanup afterward.
                    break;
                } else {
                    throw new DriverFailure("UNEXPECTED_WORKER_FRAME");
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            outcome = failure("CANCELLED", "CANCELLED");
        } catch (DriverFailure failed) {
            String status = "TIMED_OUT".equals(failed.getMessage()) ? "TIMED_OUT"
                    : "CANCELLED".equals(failed.getMessage()) ? "CANCELLED" : "UNKNOWN";
            outcome = failure(status, failed.getMessage());
        } catch (IOException | ExecutionException | RuntimeException failed) {
            outcome = failure("UNKNOWN", "GRAPH_DRIVER_FAILURE");
        } finally {
            boolean cleaned;
            try {
                cleaned = stop(process, descendants) && trackingComplete;
            } finally {
                tasks.shutdownNow();
            }
            try {
                cleaned = tasks.awaitTermination(10, TimeUnit.SECONDS) && cleaned;
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                cleaned = false;
            }
            outcome = new Result(outcome.status(), outcome.errorCode(), outcome.outputs(), cleaned,
                    process == null ? null : process.pid());
            if (home != null) {
                try {
                    Files.deleteIfExists(home);
                } catch (IOException ignored) {
                    // Only an empty per-run directory is deleted; never recurse over unknown files.
                }
            }
        }
        return outcome;
    }

    private static void verify(JsonObject frame, String runId, String nonce, long sequence) throws DriverFailure {
        if (!integer(frame, "protocolVersion", 1) || !runId.equals(text(frame, "runId"))
                || !nonce.equals(text(frame, "nonce")) || !integer(frame, "seq", sequence)) {
            throw new DriverFailure("WORKER_IDENTITY_OR_SEQUENCE");
        }
    }

    private static void verifyAction(JsonObject frame, JsonObject snapshot) throws DriverFailure {
        if (text(frame, "action").startsWith("browser")
                && !text(frame, "executionScopeId").matches("[A-Za-z0-9:_-]{1,200}")) throw new DriverFailure("BROWSER_SCOPE_INVALID");
        JsonObject definitions = snapshot.getAsJsonObject("definitions");
        String reference = text(frame, "workflowRef");
        if (definitions == null || !definitions.has(reference)) throw new DriverFailure("HOST_ACTION_NOT_IN_SNAPSHOT");
        JsonArray nodes = definitions.getAsJsonObject(reference).getAsJsonObject("graph").getAsJsonArray("nodes");
        for (JsonElement element : nodes) {
            JsonObject node = element.getAsJsonObject();
            if (!text(frame, "nodeId").equals(text(node, "id"))) continue;
            JsonObject data = node.getAsJsonObject("data");
            JsonElement parameters = data.has("parameters") ? data.get("parameters") : new JsonObject();
            if ("hb.action".equals(text(data, "type")) && text(data, "action").equals(text(frame, "action"))
                    && text(data, "modelProfile").equals(text(frame, "modelProfile"))
                    && text(data, "capability").equals(text(frame, "capability"))
                    && parameters.equals(frame.get("parameters"))) return;
            break;
        }
        throw new DriverFailure("HOST_ACTION_NOT_IN_SNAPSHOT");
    }

    private static void checkDeadline(long deadline, BooleanSupplier cancelled) throws DriverFailure {
        if (cancelled.getAsBoolean()) throw new DriverFailure("CANCELLED");
        if (System.nanoTime() >= deadline) throw new DriverFailure("TIMED_OUT");
    }

    private static void write(Process process, JsonObject frame) throws IOException, DriverFailure {
        byte[] bytes = (GSON.toJson(frame) + "\n").getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_FRAME_BYTES) throw new DriverFailure("FRAME_TOO_LARGE");
        process.getOutputStream().write(bytes);
        process.getOutputStream().flush();
    }

    private static void writeBounded(ExecutorService tasks, Process process, JsonObject frame, long deadline,
                                     BooleanSupplier cancelled) throws DriverFailure, InterruptedException, ExecutionException {
        Future<?> writer = tasks.submit(() -> {
            write(process, frame);
            return null;
        });
        try {
            while (true) {
                checkDeadline(deadline, cancelled);
                try {
                    writer.get(25, TimeUnit.MILLISECONDS);
                    return;
                } catch (TimeoutException waiting) {
                    // A worker that stops reading stdin must not defeat the host deadline.
                }
            }
        } finally {
            if (!writer.isDone()) writer.cancel(true);
        }
    }

    static void readOutput(InputStream stream, ArrayBlockingQueue<Incoming> output) {
        try {
            String terminal = "WORKER_EOF";
            try {
                while (true) {
                    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                    int next;
                    while ((next = stream.read()) != -1 && next != '\n') {
                        if (buffer.size() >= MAX_FRAME_BYTES) throw new IOException("FRAME_TOO_LARGE");
                        buffer.write(next);
                    }
                    if (next == -1) break;
                    output.put(new Incoming(parseFrame(buffer.toString(StandardCharsets.UTF_8)), null));
                }
            } catch (IOException | RuntimeException failed) {
                terminal = "INVALID_WORKER_FRAME";
            }
            output.put(new Incoming(null, terminal));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    private static void drain(InputStream stream) {
        try {
            byte[] buffer = new byte[4096];
            while (stream.read(buffer) != -1) { /* Discard untrusted diagnostic text. */ }
        } catch (IOException ignored) {
            // Process shutdown closes the diagnostic pipe.
        }
    }

    private static boolean stop(Process process, Set<ProcessHandle> descendants) {
        if (process == null) return true;
        boolean observed = observeDescendants(process, descendants);
        for (ProcessHandle child : descendants) observed = terminate(child, false) && observed;
        observed = terminate(process.toHandle(), false) && observed;
        try {
            if (!process.waitFor(300, TimeUnit.MILLISECONDS)) observed = terminate(process.toHandle(), true) && observed;
            for (ProcessHandle child : descendants) observed = terminate(child, true) && observed;
            process.waitFor(1, TimeUnit.SECONDS);
        } catch (InterruptedException interrupted) {
            observed = terminate(process.toHandle(), true) && observed;
            for (ProcessHandle child : descendants) observed = terminate(child, true) && observed;
            Thread.currentThread().interrupt();
        }
        return observed && !process.isAlive() && descendants.stream().noneMatch(ProcessHandle::isAlive);
    }

    private static boolean terminate(ProcessHandle process, boolean force) {
        try {
            if (process.isAlive()) {
                if (force) process.destroyForcibly();
                else process.destroy();
            }
            return true;
        } catch (RuntimeException denied) {
            return false;
        }
    }

    /** Bounded strict JSON object parser also used for persisted workflow documents. */
    public static JsonObject parseFrame(String text) throws IOException {
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > MAX_FRAME_BYTES) throw new IOException("FRAME_TOO_LARGE");
        try (JsonReader reader = new JsonReader(new StringReader(text))) {
            reader.setLenient(false);
            JsonElement value = readValue(reader, 0);
            if (!value.isJsonObject() || reader.peek() != JsonToken.END_DOCUMENT) throw new IOException("INVALID_WORKER_FRAME");
            return value.getAsJsonObject();
        }
    }

    private static JsonElement readValue(JsonReader reader, int depth) throws IOException {
        if (depth > 64) throw new IOException("FRAME_DEPTH_LIMIT");
        switch (reader.peek()) {
            case BEGIN_OBJECT:
                JsonObject object = new JsonObject();
                reader.beginObject();
                while (reader.hasNext()) {
                    String name = reader.nextName();
                    if (object.has(name)) throw new IOException("DUPLICATE_FRAME_FIELD");
                    object.add(name, readValue(reader, depth + 1));
                }
                reader.endObject();
                return object;
            case BEGIN_ARRAY:
                JsonArray array = new JsonArray();
                reader.beginArray();
                while (reader.hasNext()) array.add(readValue(reader, depth + 1));
                reader.endArray();
                return array;
            case STRING:
                return new JsonPrimitive(reader.nextString());
            case NUMBER:
                return new JsonPrimitive(new BigDecimal(reader.nextString()));
            case BOOLEAN:
                return new JsonPrimitive(reader.nextBoolean());
            case NULL:
                reader.nextNull();
                return JsonNull.INSTANCE;
            default:
                throw new IOException("INVALID_WORKER_FRAME");
        }
    }

    private static boolean integer(JsonObject frame, String field, long expected) {
        return frame.has(field) && frame.get(field).isJsonPrimitive() && frame.getAsJsonPrimitive(field).isNumber()
                && Long.toString(expected).equals(frame.get(field).getAsString());
    }

    private static boolean observeDescendants(Process process, Set<ProcessHandle> descendants) {
        try {
            process.descendants().forEach(descendants::add);
            return true;
        } catch (RuntimeException unavailable) {
            // A denied OS process query is not proof that no descendants exist.
            return false;
        }
    }

    private static JsonObject envelope(String runId, String nonce, String type) {
        JsonObject frame = new JsonObject();
        frame.addProperty("protocolVersion", 1);
        frame.addProperty("runId", runId);
        frame.addProperty("nonce", nonce);
        frame.addProperty("type", type);
        return frame;
    }

    private static String text(JsonObject value, String name) {
        return value.has(name) && !value.get(name).isJsonNull() ? value.get(name).getAsString() : "";
    }

    private static String safeCode(String value, String fallback) {
        return value != null && value.matches("[A-Z][A-Z0-9_]{0,79}") ? value : fallback;
    }

    private static Result failure(String status, String code) {
        return new Result(status, code, new JsonObject(), false, null);
    }

    /** Administrator-owned executable and source paths, never workflow-supplied commands. */
    public record Configuration(Path python, Path worker, String pythonPath) { }

    /** Typed action outcome returned by the trusted Manager adapter. */
    public record ActionResult(boolean success, JsonObject outputs, String errorCode) { }

    /** Graph outcome and independently verified process cleanup. */
    public record Result(String status, String errorCode, JsonObject outputs, boolean processCleaned, Long processId) { }

    /** Manager-owned implementation for the finite supported action set. */
    @FunctionalInterface
    public interface ActionHandler {
        ActionResult execute(JsonObject request, BooleanSupplier cancelled) throws Exception;

        default void settle(String runId) { }

        default void settle(String runId, String rootStatus) { settle(runId); }

        default void invocation(JsonObject frame) { }

        default boolean release(String runId) { return true; }

        default void terminal(String runId, String status, String errorCode) { }

    }

    record Incoming(JsonObject frame, String error) { }

    private static final class DriverFailure extends Exception {
        private DriverFailure(String code) { super(code); }
    }
}
