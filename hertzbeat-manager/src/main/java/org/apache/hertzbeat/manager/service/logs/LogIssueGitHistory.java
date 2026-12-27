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

package org.apache.hertzbeat.manager.service.logs;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/** Read only immutable local Git objects, with one time and output budget for the whole attribution. */
final class LogIssueGitHistory {
    static final Pattern SHA = Pattern.compile("(?:[0-9a-f]{40}|[0-9a-f]{64})");
    private final Path repository;
    private final long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
    private int remainingBytes = 32768;

    LogIssueGitHistory(Path repository) { this.repository = repository; }

    record Match(String sha, Instant authored, LogIssueSourceFrame frame) { }

    record Result(String state, Match match, List<String> nearby) {
        static Result state(String state) { return new Result(state, null, List.of()); }
    }

    Result inspect(String revision, List<LogIssueSourceFrame> frames, Instant first) throws IOException, InterruptedException {
        if (!SHA.matcher(revision).matches() || frames.isEmpty()) return Result.state("insufficient");
        if (!"false".equals(run("rev-parse", "--is-shallow-repository").value())) return Result.state("unavailable");
        if (!revision.equals(run("rev-parse", "--verify", revision + "^{commit}").value())
                || run("merge-base", "--is-ancestor", revision, "HEAD").code() != 0) return Result.state("unverified_revision");
        var matches = new ArrayList<Match>();
        for (var frame : frames) {
            var entry = run("ls-tree", "--format=%(objectmode)", revision, "--", frame.path());
            if (entry.code() != 0) return Result.state("unavailable");
            // Git also stores a symlink's target as a blob. It is not a line of deployed source.
            if (!"100644".equals(entry.value()) && !"100755".equals(entry.value())) continue;
            var blame = run("blame", "--no-textconv", "--ignore-revs-file", "", "--incremental",
                    "-L", frame.line() + "," + frame.line(), revision, "--", frame.path());
            if (blame.code() != 0) return Result.state("insufficient");
            String hash = blame.value().split(" ", 2)[0];
            var time = blame.value().lines().filter(s -> s.startsWith("author-time ")).findFirst();
            if (!SHA.matcher(hash).matches() || time.isEmpty()) return Result.state("unavailable");
            matches.add(new Match(hash, Instant.ofEpochSecond(Long.parseLong(time.get().substring(12))), frame));
        }
        var choice = choose(matches, first);
        if (choice.match() == null) return choice;
        var winner = choice.match();
        String path = winner.frame().path();
        var history = run("log", "-6", "--no-decorate", "--no-show-signature", "--format=%H", "--ancestry-path", winner.sha() + ".." + revision, "--",
                path.contains("/") ? path.substring(0, path.lastIndexOf('/')) : ".");
        if (history.code() != 0) return Result.state("unavailable");
        var touched = matches.stream().map(Match::sha).toList();
        return new Result("matched", winner, history.value().lines().filter(s -> SHA.matcher(s).matches() && !touched.contains(s)).toList());
    }

    static Result choose(List<Match> matches, Instant first) {
        var eligible = matches.stream().filter(m -> m.authored().isBefore(first) && !m.authored().isBefore(first.minus(Duration.ofDays(90))))
                .sorted(Comparator.comparing(Match::authored).reversed()).toList();
        if (eligible.isEmpty()) return Result.state("insufficient");
        var winner = eligible.getFirst();
        if (eligible.stream().anyMatch(m -> m.authored().equals(winner.authored()) && !m.sha().equals(winner.sha()))) {
            return Result.state("ambiguous");
        }
        return new Result("matched", winner, List.of());
    }

    private record Output(int code, String value) { }

    private Output run(String... arguments) throws IOException, InterruptedException {
        long remaining = deadline - System.nanoTime();
        if (remaining <= 0) throw new IOException("Local Git lookup timed out");
        var cmd = new ArrayList<>(List.of("git", "--no-pager", "--no-optional-locks", "--no-lazy-fetch", "--no-replace-objects",
                "--literal-pathspecs", "-c", "protocol.allow=never", "-c", "core.fsmonitor=false", "-C", repository.toString()));
        cmd.addAll(Arrays.asList(arguments));
        var builder = new ProcessBuilder(cmd).redirectError(ProcessBuilder.Redirect.DISCARD);
        var env = builder.environment();
        env.keySet().removeIf(k -> k.startsWith("GIT_"));
        env.put("GIT_CONFIG_NOSYSTEM", "1");
        env.put("GIT_CONFIG_GLOBAL", "/dev/null");
        env.put("GIT_TERMINAL_PROMPT", "0");
        env.put("GIT_ALLOW_PROTOCOL", "");
        var process = builder.start();
        try {
            process.getOutputStream().close();
            int limit = remainingBytes;
            var reader = new java.util.concurrent.FutureTask<>(() -> {
                try (var input = process.getInputStream()) {
                    return input.readNBytes(limit + 1);
                }
            });
            Thread.ofVirtual().start(reader);
            byte[] bytes;
            try { bytes = reader.get(Math.max(1, deadline - System.nanoTime()), TimeUnit.NANOSECONDS); }
            catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException failed) { throw new IOException(failed); }
            if (bytes.length > limit) throw new IOException("Local Git output exceeded the limit");
            remainingBytes -= bytes.length;
            if (!process.waitFor(Math.max(0, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)) throw new IOException("Local Git lookup timed out");
            return new Output(process.exitValue(), new String(bytes, StandardCharsets.UTF_8).strip());
        } finally {
            if (process.isAlive()) process.destroyForcibly();
        }
    }
}
