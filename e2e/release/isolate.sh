#!/usr/bin/env bash

# Licensed to the Apache Software Foundation (ASF) under one
# or more contributor license agreements.  See the NOTICE file
# distributed with this work for additional information
# regarding copyright ownership.  The ASF licenses this file
# to you under the Apache License, Version 2.0 (the
# "License"); you may not use this file except in compliance
# with the License.  You may obtain a copy of the License at
#
#   http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

set -euo pipefail
umask 077

work=$(realpath "$1")
arch=$2
group=$3
run=$4
shift 4
test "$(id -u)" != 0
[[ -d "$work" && -O "$work" ]]
mkdir -m 700 "$work/var-log" "$work/home"
node_dir=$(dirname "$(command -v node)")
journal=
if [[ "$group" == relay ]]; then
  journal=$(mktemp -d "$work/var-log/.syslog-XXXXXX")
fi

# php.sh pins the Ubuntu 8.3 CLI independently of the runner's current alternatives.
# Keep the system conf.d directory. Only this test's copy of php.ini may be edited.
php_ini=
if [[ "$group" == php ]]; then
  [[ "$work" =~ ^/[a-zA-Z0-9_./+@-]+$ && -d "$work/tools/ext" ]]
  [[ -x "$work/tools/bin/php" && "$work/tools/bin/php" -ef /usr/bin/php8.3 ]]
  php_ini="$work/php-cli.ini"
  if [[ ! -e "$php_ini" && ! -L "$php_ini" ]]; then
    (set -C; printf 'extension_dir=%s/tools/ext\n' "$work" > "$php_ini")
  fi
  [[ -f "$php_ini" && ! -L "$php_ini" && -O "$php_ini" && $(stat -c %a:%h "$php_ini") == 600:1 ]]
  printf 'extension_dir=%s/tools/ext\n' "$work" | cmp -s - "$php_ini"
fi

# Do only the kernel setup as root. No credentials, runner tokens, proxy or Docker
# environment are passed through. Killing the PID namespace also reaps orphan JVMs.
exec sudo -n /usr/bin/unshare --mount --net --pid --fork --kill-child --uts \
  --mount-proc --propagation private /bin/bash -ceu '
    test "$2" != "$(/usr/bin/readlink /proc/self/ns/mnt)"
    /usr/sbin/ip link set lo up
    /usr/bin/hostname hb-release
    # The unmodified logger command must never reach the host journal.
    if test -n "$1"; then
      test "$(/usr/bin/readlink /dev/log)" = /run/systemd/journal/dev-log
      original=$(/usr/bin/stat -Lc %d:%i /run/systemd/journal)
      /usr/bin/mount --bind "$1" /run/systemd/journal
      test "$original" != "$(/usr/bin/stat -Lc %d:%i /run/systemd/journal)"
      test "$1" -ef /run/systemd/journal
      test ! -e /dev/log
      test -z "$(/usr/bin/ls -A /run/systemd/journal)"
    fi
    if test -n "$3"; then
      php_target=/etc/php/8.3/cli/php.ini
      test "$3" = "$4/php-cli.ini"
      test "$(/usr/bin/stat -c %u:%a:%h "$3")" = "$5:600:1"
      test -f "$3"
      test ! -L "$3"
      test -f "$php_target"
      test "$(/usr/bin/realpath -e "$php_target")" = "$php_target"
      test "$(/usr/bin/findmnt -no PROPAGATION -T "$php_target")" = private
      test ! "$3" -ef "$php_target"
      /usr/bin/mount --bind "$3" "$php_target"
      test "$3" -ef "$php_target"
    fi
    shift 3
    /usr/bin/mount --bind "$1/var-log" /var/log
    shift
    exec /usr/bin/setpriv --reuid "$1" --regid "$2" --clear-groups --no-new-privs \
      --bounding-set=-all /usr/bin/env -i "${@:3}"
  ' -- "$journal" "$(readlink /proc/self/ns/mnt)" "$php_ini" "$work" "$(id -u)" "$(id -g)" \
  HOME="$work/home" LANG=C.UTF-8 TZ=UTC USER="$(id -un)" \
  PATH="$work/tools/go/bin:$node_dir:/usr/local/bin:/usr/bin:/bin" \
  GOTOOLCHAIN=local GOMAXPROCS=2 PYTHONDONTWRITEBYTECODE=1 \
  PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:?}" \
  LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" FONTCONFIG_FILE="${FONTCONFIG_FILE:-/etc/fonts/fonts.conf}" \
  /usr/bin/python3 -B e2e/release/services.py "$work" "$arch" "$group" "$run" "$@"
