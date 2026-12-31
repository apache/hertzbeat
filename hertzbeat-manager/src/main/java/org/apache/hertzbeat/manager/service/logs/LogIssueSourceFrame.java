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

import java.net.URI;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Map Python, unminified JS and JVM file/line coordinates to literal repository-relative paths. */
record LogIssueSourceFrame(String path, int line) {
    private static final Pattern PYTHON = Pattern.compile("^\\s*File \"([^\"]+)\", line ([0-9]{1,7}), in .+$");
    private static final Pattern JS = Pattern.compile("^\\s*(?:at (?:.*? \\()?|[^@]*@)([^()]+?):([0-9]{1,7}):[0-9]{1,7}\\)?$");
    private static final Pattern JVM = Pattern.compile("^\\s*at (?:[^/ ]+/)?([\\w.$]+)\\.[\\w$<>]+\\(([\\w$.-]+\\.java):([0-9]{1,7})\\)$");
    static final int MAX_FRAMES = 12;

    static List<LogIssueSourceFrame> read(String stack, LogIssueSourceRepositories.Binding binding) {
        if (stack == null || stack.length() > 131072) return List.of();
        var result = new LinkedHashSet<LogIssueSourceFrame>();
        for (String text : stack.split("\\R")) {
            if (text.length() > 4096) continue;
            var frame = parse(text, binding);
            if (frame != null) result.add(frame);
            if (result.size() > MAX_FRAMES) return List.of();
        }
        return List.copyOf(result);
    }

    private static LogIssueSourceFrame parse(String text, LogIssueSourceRepositories.Binding binding) {
        Matcher m = PYTHON.matcher(text);
        if (!m.matches()) m = JS.matcher(text);
        if (m.matches()) {
            String path = m.group(1);
            if (path.startsWith("file:")) {
                try {
                    URI uri = URI.create(path);
                    if (uri.getAuthority() != null || uri.getFragment() != null || uri.getQuery() != null) return null;
                    path = uri.getPath();
                } catch (IllegalArgumentException invalid) { return null; }
            }
            if (path == null) return null;
            path = path.replace('\\', '/');
            if (path.startsWith("/") || path.matches("^[A-Za-z]:/.*")) {
                String root = binding.runtimeRoot();
                if (root == null || root.isBlank()) return null;
                String prefix = root.replace('\\', '/').replaceAll("/+$", "") + "/";
                if (!path.startsWith(prefix)) return null;
                path = path.substring(prefix.length());
            }
            return coordinate(binding.sourceDirectory(), path, m.group(2));
        }
        m = JVM.matcher(text);
        if (!m.matches()) return null;
        String klass = m.group(1);
        int dot = klass.lastIndexOf('.');
        String file = (dot < 0 ? "" : klass.substring(0, dot + 1).replace('.', '/')) + m.group(2);
        return coordinate(binding.sourceDirectory(), file, m.group(3));
    }

    private static LogIssueSourceFrame coordinate(String directory, String path, String line) {
        String relative = directory == null || directory.isBlank() ? path : directory + "/" + path;
        if (relative.isBlank() || relative.length() > 1024 || relative.contains(":") || relative.chars().anyMatch(Character::isISOControl)) return null;
        for (String part : relative.split("/", -1)) {
            if (part.isEmpty() || ".".equals(part) || "..".equals(part) || ".git".equals(part)) return null;
        }
        int number = Integer.parseInt(line);
        return number > 0 ? new LogIssueSourceFrame(relative, number) : null;
    }
}
