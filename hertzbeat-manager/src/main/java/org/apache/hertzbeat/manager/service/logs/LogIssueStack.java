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

import java.util.regex.Pattern;

/** Describes the throwing exception in a stored Python, JVM or JavaScript trace. */
record LogIssueStack(String type, String message, String frame) {
    private static final String PYTHON_CAUSE = "\nThe above exception was the direct cause of the following exception:";
    private static final String JAVA_CAUSE = "\nCaused by: ";
    private static final Pattern SHARED = Pattern.compile("\\.\\.\\. (\\d{1,6}) more");
    private static final Pattern EXCEPTION = Pattern.compile("([\\p{L}_$][\\p{L}\\p{N}_.$]*): (\\S.*)");
    private static final Pattern PYTHON = Pattern.compile("^\\s*File \"([^\"]+)\", line \\d+, in (\\S.*)$");
    private static final Pattern CALL = Pattern.compile("^\\s*at\\s+(.+?)\\s*\\(([^()]+?):\\d+(?::\\d+)?\\)\\s*$");
    private static final Pattern JS = Pattern.compile("^\\s*(?:at\\s+|([^@\\s]*)@)([^()\\s]+?):\\d+(?::\\d+)?\\s*$");

    private static final int MAX_STACK = 131072;
    private static final int MAX_MESSAGE = 16384;

    // Standard Python tracebacks end with the exception; Java and JavaScript print it on the first line.
    static String reportedMessage(String type, String stack) {
        if (type == null || stack == null || stack.length() > MAX_STACK) {
            return null;
        }
        String heading;
        if (stack.startsWith("Traceback (most recent call last):")) {
            String trace = stack.stripTrailing();
            heading = trace.substring(trace.lastIndexOf('\n') + 1);
        } else {
            int end = stack.indexOf('\n');
            heading = (end < 0 ? stack : stack.substring(0, end)).stripTrailing();
            if (heading.startsWith("Exception in thread \"")) {
                int endThread = heading.indexOf("\" ", "Exception in thread \"".length());
                if (endThread >= 0) {
                    heading = heading.substring(endThread + 2);
                }
            }
        }
        var match = EXCEPTION.matcher(heading);
        return heading.length() <= MAX_MESSAGE && match.matches() && type.equals(match.group(1)) ? match.group(2) : null;
    }

    static LogIssueStack read(String type, String message, String stack) {
        if (type == null || message == null || stack == null || stack.length() > MAX_STACK || message.length() > MAX_MESSAGE) {
            return null;
        }
        String lines = stack.replace("\r\n", "\n");
        int python = lines.indexOf(PYTHON_CAUSE);
        if (python > 0 && lines.startsWith("Traceback (most recent call last):")) {
            String cause = lines.substring(0, python).stripTrailing();
            return describe(cause.substring(cause.lastIndexOf('\n') + 1), throwSite(cause));
        }
        if (lines.contains(JAVA_CAUSE)) {
            return javaCause(lines.split(JAVA_CAUSE, -1));
        }
        String frame = throwSite(lines);
        return frame == null ? null : new LogIssueStack(type, message, frame);
    }

    private static LogIssueStack javaCause(String[] chain) {
        String root = chain[chain.length - 1];
        int end = root.indexOf('\n');
        if (end < 0) {
            return null;
        }
        String trace = withoutSuppressed(root.substring(end + 1));
        String frame = throwSite(trace);
        int shared = sharedFrames(trace);
        // A JVM "... N more" reuses the last N frames of the enclosing exception, including its own shared suffix.
        for (int parent = chain.length - 2; frame == null && shared > 0 && parent >= 0; parent--) {
            String enclosing = withoutSuppressed(chain[parent]);
            int inherited = sharedFrames(enclosing);
            if (shared > inherited) {
                var frames = enclosing.lines().map(String::strip).filter(line -> line.startsWith("at ")).toList();
                int first = frames.size() - (shared - inherited);
                if (first < 0) {
                    return null;
                }
                frame = throwSite(String.join("\n", frames.subList(first, frames.size())));
                shared = inherited;
            }
        }
        return describe(root.substring(0, end), frame);
    }

    private static String withoutSuppressed(String section) {
        int suppressed = section.indexOf("\n\tSuppressed: ");
        return (suppressed < 0 ? section : section.substring(0, suppressed)).stripTrailing();
    }

    private static int sharedFrames(String trace) {
        var match = SHARED.matcher(trace.substring(trace.lastIndexOf('\n') + 1).strip());
        return match.matches() ? Integer.parseInt(match.group(1)) : 0;
    }

    private static LogIssueStack describe(String heading, String frame) {
        if (frame == null || heading.length() > MAX_MESSAGE) {
            return null;
        }
        var match = EXCEPTION.matcher(heading);
        return match.matches() ? new LogIssueStack(match.group(1), match.group(2), frame) : null;
    }

    private static String throwSite(String stack) {
        String python = null;
        for (String line : stack.split("\\R")) {
            if (line.length() > 4096) {
                continue;
            }
            var py = PYTHON.matcher(line);
            if (py.matches()) {
                python = filename(py.group(1)) + " · " + py.group(2).strip();
                continue;
            }
            var call = CALL.matcher(line);
            if (call.matches()) return filename(call.group(2)) + " · " + call.group(1).strip();
            var js = JS.matcher(line);
            if (js.matches()) return filename(js.group(2)) + (js.group(1) == null ? "" : " · " + js.group(1));
        }
        return python;
    }

    private static String filename(String path) {
        return path.substring(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
    }
}
