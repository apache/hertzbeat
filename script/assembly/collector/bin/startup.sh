#!/bin/bash

# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

# project name
SERVER_NAME="${project.artifactId}"

# jar file name
JAR_NAME="${project.build.finalName}.jar"

CDPATH= cd -P -- "$(dirname -- "$0")/.." || exit 1
DEPLOY_DIR="$PWD"
source "$DEPLOY_DIR/bin/collector-process.sh" || exit 1

CONF_DIR="$DEPLOY_DIR/config"
SERVER_PORT=1159

PIDS="$(collector_pids "$DEPLOY_DIR" "$JAR_NAME")"
if [ "$1" = "status" ]; then
    if [ -n "$PIDS" ]; then
        echo "The HertzBeat $SERVER_NAME is running...!"
        echo "PID: $PIDS"
        exit 0
    else
        echo "The HertzBeat $SERVER_NAME is stopped"
        exit 0
    fi
fi

if [ -n "$PIDS" ]; then
    echo "ERROR: The HertzBeat $SERVER_NAME already started!"
    echo "PID: $PIDS"
    exit 1
fi

port_listening() {
    local flags=-tln listeners
    [[ $OSTYPE == darwin* ]] && flags=-an
    if ! listeners=$(LC_ALL=C netstat "$flags"); then
        echo "ERROR: Unable to check port $SERVER_PORT. Verify netstat is installed and working." >&2
        exit 1
    fi
    awk -v port="$SERVER_PORT" '
        $1 ~ /^tcp/ && $4 ~ ("[.:]" port "$") && $6 == "LISTEN" { found = 1 }
        END { exit !found }
    ' <<<"$listeners"
}

if port_listening; then
    echo "ERROR: netstat the HertzBeat $SERVER_NAME port $SERVER_PORT already used!"
    exit 1
fi
if command -v lsof >/dev/null && lsof -nP -iTCP:"$SERVER_PORT" -sTCP:LISTEN >/dev/null; then
    echo "ERROR: lsof the HertzBeat $SERVER_NAME port $SERVER_PORT already used!"
    exit 1
fi

MAIN_CLASS="org.apache.hertzbeat.collector.Collector"
LIB_PATH="$DEPLOY_DIR/lib"
EXT_LIB_PATH="$DEPLOY_DIR/ext-lib"
CLASSPATH="$DEPLOY_DIR/$JAR_NAME:$LIB_PATH/*:$EXT_LIB_PATH/*"
LOGS_DIR="$DEPLOY_DIR/logs"
mkdir -p -- "$LOGS_DIR" || exit 1

JAVA_OPTS=(
    -Duser.timezone=Asia/Shanghai -Dfile.encoding=UTF-8 -Doracle.jdbc.timezoneAsRegion=false
    --add-opens=java.base/java.nio=org.apache.arrow.memory.core,ALL-UNNAMED
    -server -XX:SurvivorRatio=6 -XX:+UseParallelGC -XX:+HeapDumpOnOutOfMemoryError
    "-XX:HeapDumpPath=$LOGS_DIR" "-Dlogging.path=$LOGS_DIR"
)
if [[ -f "$CONF_DIR/logback-spring.xml" ]]; then
    JAVA_OPTS+=("-Dlogging.config=$CONF_DIR/logback-spring.xml")
fi
JAVA_OPTS+=("-Dspring.config.location=$CONF_DIR/" -cp "$CLASSPATH" "$MAIN_CLASS")

echo "You can review logs at $LOGS_DIR"
echo "Starting the HertzBeat $SERVER_NAME ..."
if [[ -f ./java/bin/java ]]; then
    echo "Use the inner package jdk to start"
    JAVA_CMD=./java/bin/java
elif command -v java >/dev/null; then
    echo "Use the system environment jdk to start"
    JAVA_CMD=java
else
    echo "ERROR: The HertzBeat collector requires Java 25 or later. Add java to PATH."
    exit 1
fi
nohup "$JAVA_CMD" "${JAVA_OPTS[@]}" >"$LOGS_DIR/startup.log" 2>&1 &
PID=$!

deadline=$((SECONDS + 120))
while (( SECONDS < deadline )); do
    echo "... "
    sleep 1
    if ! kill -0 "$PID" 2>/dev/null; then
        echo "ERROR: The HertzBeat $SERVER_NAME exited. Check $LOGS_DIR/startup.log" >&2
        exit 1
    fi
    if port_listening; then
        echo "Service Start Success!"
        echo "Service PID: $PID"
        exit 0
    fi
done

echo "ERROR: Timed out waiting for port $SERVER_PORT. Check PID $PID and $LOGS_DIR/startup.log before retrying." >&2
exit 1
