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

package org.apache.hertzbeat.collector.collect.script;

import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.Charset;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.collector.collect.AbstractCollect;
import org.apache.hertzbeat.collector.collect.common.OneRowResponseSupport;
import org.apache.hertzbeat.collector.constants.CollectorConstants;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.ScriptProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.CommonUtil;
import org.springframework.util.Assert;
import org.springframework.util.StringUtils;

/**
 * Script protocol collection implementation
 */
@Slf4j
public class ScriptCollectImpl extends AbstractCollect {
    private static final String CMD = "cmd";
    private static final String BASH = "bash";
    private static final String POWERSHELL = "powershell";
    private static final String CMD_C = "/c";
    private static final String BASH_C = "-c";
    private static final String POWERSHELL_C = "-Command";
    private static final String POWERSHELL_FILE = "-File";
    private static final String PARSE_TYPE_MULTI_ROW = "multiRow";
    private static final String PARSE_TYPE_NETCAT = "netcat";
    private static final String PARSE_TYPE_LOG = "log";
    private static final long SCRIPT_TIMEOUT_MS = 30_000L;

    @Override
    public void preCheck(Metrics metrics) throws IllegalArgumentException {
        Assert.notNull(metrics, "Script collect must has Imap params");
        ScriptProtocol scriptProtocol = metrics.getScript();
        Assert.notNull(scriptProtocol, "Script collect must has Imap params");
        Assert.notNull(scriptProtocol.getCharset(), "Script charset is required");
        Assert.notNull(scriptProtocol.getParseType(), "Script parse type is required");
        Assert.notNull(scriptProtocol.getScriptTool(), "Script tool is required");
        if (!(StringUtils.hasText(scriptProtocol.getScriptCommand()) || StringUtils.hasText(scriptProtocol.getScriptPath()))) {
            throw new IllegalArgumentException("At least one script command or script path is required.");
        }
    }

    @Override
    public void collect(CollectRep.MetricsData.Builder builder, Metrics metrics) {
        ScriptProtocol scriptProtocol = metrics.getScript();
        long startTime = System.currentTimeMillis();
        var inlinePermit = org.apache.hertzbeat.common.entity.job.InlineCollectionPermit.find(metrics);
        ProcessBuilder processBuilder;
        // use command
        if (StringUtils.hasText(scriptProtocol.getScriptCommand())) {
            switch (scriptProtocol.getScriptTool()) {
                case BASH -> processBuilder = new ProcessBuilder(BASH, BASH_C, scriptProtocol.getScriptCommand().trim());
                case CMD -> processBuilder = new ProcessBuilder(CMD, CMD_C, scriptProtocol.getScriptCommand().trim());
                case POWERSHELL -> processBuilder = new ProcessBuilder("powershell.exe", POWERSHELL_C, scriptProtocol.getScriptCommand().trim());
                default -> {
                    builder.setCode(CollectRep.Code.FAIL);
                    builder.setMsg("Not support script tool:" + scriptProtocol.getScriptTool());
                    return;
                }
            }
        // use command file
        } else if (StringUtils.hasText((scriptProtocol.getScriptPath()))) {
            switch (scriptProtocol.getScriptTool()) {
                case BASH -> processBuilder = new ProcessBuilder(BASH, scriptProtocol.getScriptPath().trim());
                case CMD -> processBuilder = new ProcessBuilder(CMD,  scriptProtocol.getScriptPath().trim());
                case POWERSHELL -> processBuilder = new ProcessBuilder(POWERSHELL, POWERSHELL_FILE, scriptProtocol.getScriptPath().trim());
                default -> {
                    builder.setCode(CollectRep.Code.FAIL);
                    builder.setMsg("Not support script tool:" + scriptProtocol.getScriptTool());
                    return;
                }
            }
        } else {
            builder.setCode(CollectRep.Code.FAIL);
            builder.setMsg("At least one script command or script path is required.");
            return;
        }
        // set work directory
        String workDirectory = scriptProtocol.getWorkDirectory();
        if (StringUtils.hasText(workDirectory)) {
            processBuilder.directory(new File(workDirectory));
        }
        // execute command
        Process process = null;
        try {
            if (inlinePermit != null) {
                inlinePermit.consume(processBuilder.command(),
                        processBuilder.directory() == null ? System.getProperty("user.dir") : processBuilder.directory().getAbsolutePath());
            }
            process = processBuilder.start();
            if (inlinePermit != null) inlinePermit.markStarted();
            BufferedReader reader = new BufferedReader(new InputStreamReader(process.getInputStream(), Charset.forName(scriptProtocol.getCharset())));
            BufferedReader errorReader = new BufferedReader(
                    new InputStreamReader(process.getErrorStream(), Charset.forName(scriptProtocol.getCharset())));
            // drain stderr on its own thread: a full stderr pipe would deadlock the stdout read;
            // StringBuffer because the drainer may still be writing when the buffer is read
            StringBuffer errorBuffer = new StringBuffer();
            Thread errorDrainer = new Thread(() -> {
                try {
                    String errorLine;
                    while ((errorLine = errorReader.readLine()) != null) {
                        if (StringUtils.hasText(errorLine)) {
                            errorBuffer.append(errorLine).append("\n");
                        }
                    }
                } catch (IOException e) {
                    log.warn("read script error stream failed: {}", e.getMessage());
                }
            });
            errorDrainer.setDaemon(true);
            errorDrainer.start();
            StringBuffer outputBuffer = new StringBuffer();
            Thread outputDrainer = new Thread(() -> {
                try {
                    outputBuffer.append(readResponse(reader));
                } catch (IOException e) {
                    log.warn("read script output stream failed: {}", e.getMessage());
                }
            });
            outputDrainer.setDaemon(true);
            outputDrainer.start();
            final long timeoutMs = scriptTimeoutMillis();
            if (!process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                failOnScriptTimeout(process, outputDrainer, errorDrainer, builder, timeoutMs);
                return;
            }
            // bounded: a lingering grandchild can keep the pipes open after the shell exits
            outputDrainer.join(1000);
            errorDrainer.join(1000);
            if (outputDrainer.isAlive()) {
                failOnScriptTimeout(process, outputDrainer, errorDrainer, builder, timeoutMs);
                return;
            }
            String result = outputBuffer.toString();
            int exitCode = process.exitValue();
            Long responseTime = System.currentTimeMillis() - startTime;
            String errorResult = errorBuffer.toString();
            if (!StringUtils.hasText(result)) {
                if (OneRowResponseSupport.tryAppendEmptyOneRow(scriptProtocol.getParseType(), errorResult,
                        exitCode, metrics.getAliasFields(), builder, responseTime)) {
                    return;
                }
                builder.setCode(CollectRep.Code.FAIL);
                builder.setMsg(OneRowResponseSupport.buildBlankFailureMessage(errorResult, exitCode,
                        "Script exited with code: ", "Script response data is null"));
                return;
            }
            if (StringUtils.hasText(errorResult)) {
                log.warn("script command succeeded but wrote to stderr: {}", errorResult.trim());
            }
            switch (scriptProtocol.getParseType()) {
                case PARSE_TYPE_LOG -> parseResponseDataByLog(result, metrics.getAliasFields(), builder, responseTime);
                case PARSE_TYPE_NETCAT -> ScriptResponseParser.parseResponseDataByNetcat(result, metrics.getAliasFields(), builder, responseTime);
                case OneRowResponseSupport.PARSE_TYPE_ONE_ROW -> ScriptResponseParser.parseResponseDataByOne(result, metrics.getAliasFields(), builder, responseTime);
                case PARSE_TYPE_MULTI_ROW -> parseResponseDataByMulti(result, metrics.getAliasFields(), builder, responseTime);
                default -> {
                    builder.setCode(CollectRep.Code.FAIL);
                    builder.setMsg("Script collect not support this parse type: " + scriptProtocol.getParseType());
                }
            }
        } catch (IOException ioException) {
            String errorMsg = CommonUtil.getMessageFromThrowable(ioException);
            log.warn(errorMsg);
            builder.setCode(CollectRep.Code.FAIL);
            builder.setMsg("Peer io failed: " + errorMsg);
        } catch (InterruptedException interruptedException){
            if (process != null) {
                terminateProcessTree(process);
            }
            String errorMsg = CommonUtil.getMessageFromThrowable(interruptedException);
            log.warn(errorMsg);
            builder.setCode(CollectRep.Code.FAIL);
            builder.setMsg("Peer interrupt this script: " + errorMsg);
        } catch (Exception exception) {
            String errorMsg = CommonUtil.getMessageFromThrowable(exception);
            log.warn(errorMsg);
            builder.setCode(CollectRep.Code.FAIL);
            builder.setMsg(errorMsg);
        }
    }

    @Override
    public String supportProtocol() {
        return DispatchConstants.PROTOCOL_SCRIPT;
    }

    long scriptTimeoutMillis() {
        return SCRIPT_TIMEOUT_MS;
    }

    private void failOnScriptTimeout(Process process, Thread outputDrainer, Thread errorDrainer,
                                     CollectRep.MetricsData.Builder builder, long timeoutMs) throws InterruptedException {
        terminateProcessTree(process);
        outputDrainer.join(1000);
        errorDrainer.join(1000);
        builder.setCode(CollectRep.Code.FAIL);
        builder.setMsg("Script timed out after " + timeoutMs + " ms and was stopped");
    }

    private void terminateProcessTree(Process process) {
        process.descendants().forEach(ProcessHandle::destroyForcibly);
        process.destroyForcibly();
    }

    private void parseResponseDataByLog(String result, List<String> aliasFields, CollectRep.MetricsData.Builder builder, Long responseTime) {
        String[] lines = result.split("\n");
        if (lines.length + 1 < aliasFields.size()) {
            log.error("Response data not enough: {}", result);
            return;
        }
        for (String line : lines) {
            CollectRep.ValueRow.Builder valueRowBuilder = CollectRep.ValueRow.newBuilder();
            for (String alias : aliasFields) {
                if (CollectorConstants.RESPONSE_TIME.equalsIgnoreCase(alias)) {
                    valueRowBuilder.addColumn(responseTime.toString());
                } else {
                    valueRowBuilder.addColumn(line);
                }
            }
            builder.addValueRow(valueRowBuilder.build());
        }
    }

    private void parseResponseDataByMulti(String result, List<String> aliasFields,
                                          CollectRep.MetricsData.Builder builder, Long responseTime) {
        String[] lines = result.split("\n");
        if (lines.length <= 1) {
            log.error("ssh response data only has header: {}", result);
            return;
        }
        // Ignore alignment padding so headers and data rows use the same column indexes.
        String[] fields = lines[0].trim().split("\\s+");
        Map<String, Integer> fieldMapping = new HashMap<>(fields.length);
        for (int i = 0; i < fields.length; i++) {
            fieldMapping.put(fields[i].trim().toLowerCase(Locale.ROOT), i);
        }
        for (int i = 1; i < lines.length; i++) {
            String[] values = lines[i].trim().split("\\s+");
            CollectRep.ValueRow.Builder valueRowBuilder = CollectRep.ValueRow.newBuilder();
            for (String alias : aliasFields) {
                if (CollectorConstants.RESPONSE_TIME.equalsIgnoreCase(alias)) {
                    valueRowBuilder.addColumn(responseTime.toString());
                } else {
                    Integer index = fieldMapping.get(alias.toLowerCase(Locale.ROOT));
                    if (index != null && index < values.length) {
                        valueRowBuilder.addColumn(values[index]);
                    } else {
                        valueRowBuilder.addColumn(CommonConstants.NULL_VALUE);
                    }
                }
            }
            builder.addValueRow(valueRowBuilder.build());
        }
    }

    private String readResponse(BufferedReader reader) throws IOException {
        StringBuilder response = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
            if (StringUtils.hasText(line)) {
                response.append(line).append("\n");
            }
        }
        return response.toString();
    }
}
