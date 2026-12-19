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
(
  set -eu
  mkdir lib
  fetch() {
    curl -fsSL "https://repo.maven.apache.org/maven2/$1/$2/$3/$2-$3.jar" -o "lib/$2-$3.jar"
    echo "$4  lib/$2-$3.jar" | sha256sum -c -
  }
  fetch org/slf4j slf4j-api 2.0.9 0818930dc8d7debb403204611691da58e49d42c50b6ffcfdce02dadb7c3c2b6c
  fetch ch/qos/logback logback-core 1.5.32 6a904d5778d0e361a9692f9cbe68b1b0620ae0f3eda2ec2ed09102755bf036c4
  fetch ch/qos/logback logback-classic 1.5.32 2d4cf592db78be2de4d6140434c2fec170dcb16a09e8c8b7b207dbf5e31b848a
  if test -f SpringCheckout.java; then
    fetch org/springframework/boot spring-boot 4.0.3 a1cafa61ab660f42286e5c690da5fb51b20b3cd8bc08a5f1cf7cb07db1d3e2a1
    fetch org/springframework spring-aop 7.0.5 eca1a435da971e0b26557135eac556d1b6b86db7a1a5eca51d61f024bbdd60db
    fetch org/springframework spring-beans 7.0.5 6179d615d24354ddb7bfa45af86e6947853fde62e26c2198539ebdea0ff3920b
    fetch org/springframework spring-context 7.0.5 40cd97a508401b791dd6dd0f5f0a4154d5650ed7a52058bf3dcc1c3df55c32a4
    fetch org/springframework spring-core 7.0.5 768c7a3333dda332028b20ad925c2fdd3c89efad7a1daab65eb2beb762e3bc3e
    fetch org/springframework spring-expression 7.0.5 783e6495c2e4cd450b74df2c45c2f868e44e21ef82f93abd9160ecec420e911c
    fetch commons-logging commons-logging 1.3.5 6d7a744e4027649fbb50895df9497d109f98c766a637062fe8d2eabbb3140ba4
    fetch io/micrometer micrometer-observation 1.16.3 2d883ddfc8d3685b0ed3288b1a6fda8019cb7766d17efc1475c73594b011c76e
    fetch io/micrometer micrometer-commons 1.16.3 982f081cd1c1d64feaebdf415de2ba9dfef1ca882b1b86a308528e78e5bdc531
    main=SpringCheckout
    javac -proc:none -cp 'lib/*' Checkout.java SpringCheckout.java
  else
    main=Checkout
    javac -proc:none -cp 'lib/*' Checkout.java
  fi
  printf 'Main-Class: %s\nClass-Path: ' "$main" > manifest
  printf '\n  %s' lib/*.jar >> manifest
  printf '\n' >> manifest
  mkdir -p "$(dirname @entry@)"
  jar --create --file @entry@ --manifest manifest *.class
)
