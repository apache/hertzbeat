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

package org.apache.hertzbeat.manager.credential;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.function.Supplier;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.apache.hertzbeat.common.util.AesUtil;
import org.springframework.stereotype.Component;

/** Uses the deployment's existing encryption key; never creates or persists a key. */
@Component
public class CredentialCipher {

    private final Supplier<String> key;

    private final SecureRandom random = new SecureRandom();

    public CredentialCipher() { this(AesUtil::getDefaultSecretKey); }

    CredentialCipher(Supplier<String> key) { this.key = key; }

    public boolean available() {
        String value = key.get();
        return value != null && !AesUtil.DEFAULT_ENCODE_RULES.equals(value)
                && java.util.Set.of(16, 24, 32).contains(value.getBytes(StandardCharsets.UTF_8).length);
    }

    String encrypt(String reference, String plaintext) {
        if (!available()) throw new ManagedCredentialService.CredentialException("CREDENTIAL_ENCRYPTION_UNAVAILABLE");
        try {
            byte[] nonce = new byte[12];
            random.nextBytes(nonce);
            byte[] encrypted = cipher(Cipher.ENCRYPT_MODE, reference, nonce).doFinal(plaintext.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(ByteBuffer.allocate(nonce.length + encrypted.length).put(nonce).put(encrypted).array());
        } catch (Exception failure) {
            throw new ManagedCredentialService.CredentialException("CREDENTIAL_ENCRYPTION_UNAVAILABLE");
        }
    }

    String decrypt(String reference, String encrypted) {
        if (!available()) throw new ManagedCredentialService.CredentialException("CREDENTIAL_ENCRYPTION_UNAVAILABLE");
        try {
            var bytes = ByteBuffer.wrap(Base64.getDecoder().decode(encrypted));
            byte[] nonce = new byte[12];
            bytes.get(nonce);
            byte[] body = new byte[bytes.remaining()];
            bytes.get(body);
            return new String(cipher(Cipher.DECRYPT_MODE, reference, nonce).doFinal(body), StandardCharsets.UTF_8);
        } catch (Exception failure) {
            throw new ManagedCredentialService.CredentialException("CREDENTIAL_UNAVAILABLE");
        }
    }

    private Cipher cipher(int mode, String reference, byte[] nonce) throws Exception {
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key.get().getBytes(StandardCharsets.UTF_8), "AES"), new GCMParameterSpec(128, nonce));
        cipher.updateAAD(reference.getBytes(StandardCharsets.UTF_8));
        return cipher;
    }
}
