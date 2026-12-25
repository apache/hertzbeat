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

# Consult the launcher's exact JVM arguments. An identically named jar in another
# installation, or a shell quoting its command line, must never become a target.
collector_pids() {
    local root="$1" jar="$2" pid command arg count
    local config="-Dspring.config.location=$root/config/"
    local classpath="$root/$jar:$root/lib/*:$root/ext-lib/*"
    local main="org.apache.hertzbeat.collector.Collector"
    local -a args

    while read -r pid command; do
        [[ "$pid" =~ ^[1-9][0-9]*$ && "$pid" != 1 ]] || continue
        [[ "$command" == *" $config -cp $classpath $main" ]] || continue
        if [[ $OSTYPE == linux* ]]; then
            # ps flattens arguments, so verify the NUL boundaries before selecting a Linux JVM.
            args=()
            while IFS= read -r -d '' arg; do
                args+=("$arg")
            done < <(cat "/proc/$pid/cmdline" 2>/dev/null)
            count=${#args[@]}
            (( count >= 5 )) || continue
            [[ "${args[0]}" == java || "${args[0]}" == */java ]] || continue
            [[ "${args[count-4]}" == "$config" && "${args[count-3]}" == -cp &&
                "${args[count-2]}" == "$classpath" && "${args[count-1]}" == "$main" ]] || continue
        else
            [[ "$command" == "java "* || "$command" == "./java/bin/java "* ]] || continue
        fi
        printf '%s\n' "$pid"
    done < <(ps -ww -eo pid=,args=)
}
