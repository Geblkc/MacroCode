//! Android Keystore köprüsü.
//!
//! `secrets` dosyasının içeriğini AndroidKeyStore'da yaşayan, dışa
//! aktarılamayan bir AES-GCM anahtarıyla şifreler. Anahtar hiçbir zaman
//! uygulama dosya sistemine yazılmaz.
//!
//! Yalnızca Android hedeflerinde derlenir (`#[cfg(target_os = "android")]`).

use jni::objects::{JByteArray, JObject, JValue};
use jni::sys::jint;
use jni::JavaVM;

const ALIAS: &str = "macrocode.secrets.v1";
const CIPHER_ENCRYPT: jint = 1;
const CIPHER_DECRYPT: jint = 2;
const KEY_PURPOSE_ENCRYPT: jint = 1 << 0;
const KEY_PURPOSE_DECRYPT: jint = 1 << 1;

fn with_env<T>(f: impl FnOnce(&mut jni::JNIEnv) -> Result<T, String>) -> Result<T, String> {
    let ctx = ndk_context::android_context();
    // SAFETY: ndk_context Tauri/wry tarafından uygulama başlangıcında doldurulur.
    let vm =
        unsafe { JavaVM::from_raw(ctx.vm().cast()) }.map_err(|e| format!("android vm: {e}"))?;
    let mut env = vm
        .attach_current_thread()
        .map_err(|e| format!("attach thread: {e}"))?;
    f(&mut env)
}

fn string_array<'a>(
    env: &mut jni::JNIEnv<'a>,
    items: &[&str],
) -> Result<jni::objects::JObjectArray<'a>, String> {
    let arr = env
        .new_object_array(items.len() as i32, "java/lang/String", JObject::null())
        .map_err(|e| format!("new array: {e}"))?;
    for (i, item) in items.iter().enumerate() {
        let s = env
            .new_string(item)
            .map_err(|e| format!("array item: {e}"))?;
        env.set_object_array_element(&arr, i as i32, &s)
            .map_err(|e| format!("set array item: {e}"))?;
    }
    Ok(arr)
}

/// AndroidKeyStore'daki AES anahtarını (yoksa oluşturarak) döndürür.
fn secret_key(env: &mut jni::JNIEnv) -> Result<JObject<'static>, String> {
    let store_name = env
        .new_string("AndroidKeyStore")
        .map_err(|e| e.to_string())?;
    let ks = env
        .call_static_method(
            "java/security/KeyStore",
            "getInstance",
            "(Ljava/lang/String;)Ljava/security/KeyStore;",
            &[JValue::Object(&JObject::from(store_name))],
        )
        .and_then(|v| v.l())
        .map_err(|e| format!("KeyStore.getInstance: {e}"))?;
    let null = JObject::null();
    env.call_method(
        &ks,
        "load",
        "(Ljava/io/InputStream;)V",
        &[JValue::Object(&null)],
    )
    .map_err(|e| format!("KeyStore.load: {e}"))?;

    let alias = env.new_string(ALIAS).map_err(|e| e.to_string())?;
    let has = env
        .call_method(
            &ks,
            "containsAlias",
            "(Ljava/lang/String;)Z",
            &[JValue::Object(&JObject::from(alias))],
        )
        .and_then(|v| v.z())
        .map_err(|e| format!("containsAlias: {e}"))?;

    if !has {
        let alias2 = env.new_string(ALIAS).map_err(|e| e.to_string())?;
        let builder = env
            .new_object(
                "android/security/keystore/KeyGenParameterSpec$Builder",
                "(Ljava/lang/String;I)V",
                &[
                    JValue::Object(&JObject::from(alias2)),
                    JValue::Int(KEY_PURPOSE_ENCRYPT | KEY_PURPOSE_DECRYPT),
                ],
            )
            .map_err(|e| format!("KeyGenParameterSpec.Builder: {e}"))?;
        let modes = string_array(env, &["GCM"])?;
        let builder = env
            .call_method(
                &builder,
                "setBlockModes",
                "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                &[JValue::Object(&modes)],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("setBlockModes: {e}"))?;
        let paddings = string_array(env, &["NoPadding"])?;
        let builder = env
            .call_method(
                &builder,
                "setEncryptionPaddings",
                "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;",
                &[JValue::Object(&paddings)],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("setEncryptionPaddings: {e}"))?;
        let spec = env
            .call_method(
                &builder,
                "build",
                "()Landroid/security/keystore/KeyGenParameterSpec;",
                &[],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("build spec: {e}"))?;

        let kg_name = env.new_string("AES").map_err(|e| e.to_string())?;
        let provider = env
            .new_string("AndroidKeyStore")
            .map_err(|e| e.to_string())?;
        let kg = env
            .call_static_method(
                "javax/crypto/KeyGenerator",
                "getInstance",
                "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;",
                &[
                    JValue::Object(&JObject::from(kg_name)),
                    JValue::Object(&JObject::from(provider)),
                ],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("KeyGenerator.getInstance: {e}"))?;
        env.call_method(
            &kg,
            "init",
            "(Ljava/security/spec/AlgorithmParameterSpec;)V",
            &[JValue::Object(&spec)],
        )
        .map_err(|e| format!("KeyGenerator.init: {e}"))?;
        env.call_method(&kg, "generateKey", "()Ljavax/crypto/SecretKey;", &[])
            .map_err(|e| format!("generateKey: {e}"))?;
    }

    let alias3 = env.new_string(ALIAS).map_err(|e| e.to_string())?;
    let null_chars = JObject::null();
    let key = env
        .call_method(
            &ks,
            "getKey",
            "(Ljava/lang/String;[C)Ljava/security/Key;",
            &[
                JValue::Object(&JObject::from(alias3)),
                JValue::Object(&null_chars),
            ],
        )
        .and_then(|v| v.l())
        .map_err(|e| format!("KeyStore.getKey: {e}"))?;
    Ok(unsafe { JObject::from_raw(key.into_raw()) })
}

/// Düz metni AndroidKeyStore anahtarıyla şifreler: `iv || ciphertext`.
pub fn encrypt(plaintext: &[u8]) -> Result<Vec<u8>, String> {
    with_env(|env| {
        let key = secret_key(env)?;
        let cipher_name = env
            .new_string("AES/GCM/NoPadding")
            .map_err(|e| e.to_string())?;
        let cipher = env
            .call_static_method(
                "javax/crypto/Cipher",
                "getInstance",
                "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                &[JValue::Object(&JObject::from(cipher_name))],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("Cipher.getInstance: {e}"))?;
        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;)V",
            &[JValue::Int(CIPHER_ENCRYPT), JValue::Object(&key)],
        )
        .map_err(|e| format!("Cipher.init: {e}"))?;

        let iv = env
            .call_method(&cipher, "getIV", "()[B", &[])
            .and_then(|v| v.l())
            .map_err(|e| format!("getIV: {e}"))?;
        let iv_arr = unsafe { JByteArray::from_raw(iv.into_raw()) };
        let iv_bytes = env
            .convert_byte_array(&iv_arr)
            .map_err(|e| format!("iv bytes: {e}"))?;

        let input = env
            .byte_array_from_slice(plaintext)
            .map_err(|e| format!("byte array: {e}"))?;
        let out = env
            .call_method(
                &cipher,
                "doFinal",
                "([B)[B",
                &[JValue::Object(&JObject::from(input))],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("doFinal: {e}"))?;
        let out_arr = unsafe { JByteArray::from_raw(out.into_raw()) };
        let ct = env
            .convert_byte_array(&out_arr)
            .map_err(|e| format!("ct bytes: {e}"))?;

        let mut result = iv_bytes;
        result.extend_from_slice(&ct);
        Ok(result)
    })
}

/// `iv || ciphertext` biçimini çözer.
pub fn decrypt(data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < 13 {
        return Err("şifreli veri çok kısa".into());
    }
    with_env(|env| {
        let key = secret_key(env)?;
        let (iv_bytes, ct_bytes) = data.split_at(12);

        let iv = env
            .byte_array_from_slice(iv_bytes)
            .map_err(|e| format!("iv array: {e}"))?;
        let spec = env
            .new_object(
                "javax/crypto/spec/GCMParameterSpec",
                "(I[B)V",
                &[JValue::Int(128), JValue::Object(&JObject::from(iv))],
            )
            .map_err(|e| format!("GCMParameterSpec: {e}"))?;

        let cipher_name = env
            .new_string("AES/GCM/NoPadding")
            .map_err(|e| e.to_string())?;
        let cipher = env
            .call_static_method(
                "javax/crypto/Cipher",
                "getInstance",
                "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
                &[JValue::Object(&JObject::from(cipher_name))],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("Cipher.getInstance: {e}"))?;
        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
            &[
                JValue::Int(CIPHER_DECRYPT),
                JValue::Object(&key),
                JValue::Object(&spec),
            ],
        )
        .map_err(|e| format!("Cipher.init: {e}"))?;

        let input = env
            .byte_array_from_slice(ct_bytes)
            .map_err(|e| format!("ct array: {e}"))?;
        let out = env
            .call_method(
                &cipher,
                "doFinal",
                "([B)[B",
                &[JValue::Object(&JObject::from(input))],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("doFinal: {e}"))?;
        let out_arr = unsafe { JByteArray::from_raw(out.into_raw()) };
        env.convert_byte_array(&out_arr)
            .map_err(|e| format!("plain bytes: {e}"))
    })
}
