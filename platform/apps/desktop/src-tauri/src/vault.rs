use std::fs;
use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::{Deserialize, Serialize};

use crate::error::AppError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoredSession {
    pub server_origin: String,
    pub user_id: String,
    pub username: String,
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at_ms: i64,
}

#[derive(Debug, Serialize, Deserialize)]
struct VaultEnvelope {
    version: u8,
    backend: String,
    ciphertext: String,
    #[serde(default)]
    nonce: Option<String>,
}

/// OS-protected credential vault.
/// - On Windows: uses Win32 DPAPI (`CryptProtectData` / `CryptUnprotectData`),
///   binding tokens to the current Windows user login profile.
/// - On Linux/macOS/tests: uses AES-256-GCM with a 0600-permissioned random key.
pub struct SessionVault {
    dir: PathBuf,
}

impl SessionVault {
    pub fn new(dir: PathBuf) -> Result<Self, AppError> {
        fs::create_dir_all(&dir)?;
        Ok(Self { dir })
    }

    fn session_path(&self) -> PathBuf {
        self.dir.join("session.vault.json")
    }

    pub fn load(&self) -> Result<Option<StoredSession>, AppError> {
        let path = self.session_path();
        if !path.exists() {
            return Ok(None);
        }
        let raw = fs::read_to_string(&path)?;
        let envelope: VaultEnvelope = match serde_json::from_str(&raw) {
            Ok(env) => env,
            Err(_) => {
                // Corrupt vault file must not trap the user in a broken state.
                let _ = fs::remove_file(&path);
                return Ok(None);
            }
        };
        let plaintext = match self.decrypt(&envelope) {
            Ok(bytes) => bytes,
            Err(_) => {
                let _ = fs::remove_file(&path);
                return Ok(None);
            }
        };
        let session: StoredSession = serde_json::from_slice(&plaintext)?;
        Ok(Some(session))
    }

    pub fn save(&self, session: &StoredSession) -> Result<(), AppError> {
        let plaintext = serde_json::to_vec(session)?;
        let envelope = self.encrypt(&plaintext)?;
        let encoded = serde_json::to_vec_pretty(&envelope)?;
        atomic_write(&self.session_path(), &encoded)
    }

    pub fn clear(&self) -> Result<(), AppError> {
        let path = self.session_path();
        if path.exists() {
            // Overwrite with zeros before unlink to minimize residual token data.
            if let Ok(meta) = fs::metadata(&path) {
                let zeros = vec![0u8; meta.len().min(64 * 1024) as usize];
                let _ = fs::write(&path, zeros);
            }
            fs::remove_file(&path)?;
        }
        Ok(())
    }

    pub fn backend_name(&self) -> &'static str {
        #[cfg(target_os = "windows")]
        {
            "windows-dpapi"
        }
        #[cfg(not(target_os = "windows"))]
        {
            "aes-256-gcm"
        }
    }

    #[cfg(target_os = "windows")]
    fn encrypt(&self, plaintext: &[u8]) -> Result<VaultEnvelope, AppError> {
        let protected = dpapi::protect(plaintext)?;
        Ok(VaultEnvelope {
            version: 1,
            backend: "windows-dpapi".into(),
            ciphertext: BASE64.encode(protected),
            nonce: None,
        })
    }

    #[cfg(target_os = "windows")]
    fn decrypt(&self, envelope: &VaultEnvelope) -> Result<Vec<u8>, AppError> {
        if envelope.backend != "windows-dpapi" {
            return Err(AppError::Vault("Unsupported vault backend".into()));
        }
        let raw = BASE64
            .decode(&envelope.ciphertext)
            .map_err(|err| AppError::Vault(format!("Base64 decode failed: {err}")))?;
        dpapi::unprotect(&raw)
    }

    #[cfg(not(target_os = "windows"))]
    fn encrypt(&self, plaintext: &[u8]) -> Result<VaultEnvelope, AppError> {
        use aes_gcm::{
            aead::{Aead, KeyInit},
            Aes256Gcm, Nonce,
        };
        use rand::RngCore;

        let key = self.load_or_create_local_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key)
            .map_err(|err| AppError::Vault(format!("Cipher init failed: {err}")))?;
        let mut nonce_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let ciphertext = cipher
            .encrypt(Nonce::from_slice(&nonce_bytes), plaintext)
            .map_err(|_| AppError::Vault("Encryption failed".into()))?;
        Ok(VaultEnvelope {
            version: 1,
            backend: "aes-256-gcm".into(),
            ciphertext: BASE64.encode(ciphertext),
            nonce: Some(BASE64.encode(nonce_bytes)),
        })
    }

    #[cfg(not(target_os = "windows"))]
    fn decrypt(&self, envelope: &VaultEnvelope) -> Result<Vec<u8>, AppError> {
        use aes_gcm::{
            aead::{Aead, KeyInit},
            Aes256Gcm, Nonce,
        };

        if envelope.backend != "aes-256-gcm" {
            return Err(AppError::Vault("Unsupported vault backend".into()));
        }
        let key = self.load_or_create_local_key()?;
        let cipher = Aes256Gcm::new_from_slice(&key)
            .map_err(|err| AppError::Vault(format!("Cipher init failed: {err}")))?;
        let nonce_b64 = envelope
            .nonce
            .as_deref()
            .ok_or_else(|| AppError::Vault("Missing vault nonce".into()))?;
        let nonce_bytes = BASE64
            .decode(nonce_b64)
            .map_err(|err| AppError::Vault(format!("Invalid nonce: {err}")))?;
        if nonce_bytes.len() != 12 {
            return Err(AppError::Vault("Invalid nonce length".into()));
        }
        let ciphertext = BASE64
            .decode(&envelope.ciphertext)
            .map_err(|err| AppError::Vault(format!("Invalid ciphertext: {err}")))?;
        cipher
            .decrypt(Nonce::from_slice(&nonce_bytes), ciphertext.as_slice())
            .map_err(|_| AppError::Vault("Decryption failed".into()))
    }

    #[cfg(not(target_os = "windows"))]
    fn load_or_create_local_key(&self) -> Result<[u8; 32], AppError> {
        use rand::RngCore;
        let key_path = self.dir.join(".vault.key");
        if key_path.exists() {
            let bytes = fs::read(&key_path)?;
            if bytes.len() == 32 {
                let mut key = [0u8; 32];
                key.copy_from_slice(&bytes);
                return Ok(key);
            }
        }
        let mut key = [0u8; 32];
        rand::thread_rng().fill_bytes(&mut key);
        atomic_write(&key_path, &key)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&key_path, fs::Permissions::from_mode(0o600));
        }
        Ok(key)
    }
}

fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), AppError> {
    let tmp = target.with_extension("tmp");
    {
        use std::io::Write;
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    fs::rename(&tmp, target)?;
    Ok(())
}

#[cfg(target_os = "windows")]
mod dpapi {
    use std::ptr;

    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    use crate::error::AppError;

    const ENTROPY: &[u8] = b"snezhok.desktop.session.v1";

    pub fn protect(plaintext: &[u8]) -> Result<Vec<u8>, AppError> {
        let mut input = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(plaintext.len())
                .map_err(|_| AppError::Vault("Payload too large".into()))?,
            pbData: plaintext.as_ptr() as *mut u8,
        };
        let mut entropy = CRYPT_INTEGER_BLOB {
            cbData: ENTROPY.len() as u32,
            pbData: ENTROPY.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };

        let ok = unsafe {
            CryptProtectData(
                &mut input,
                ptr::null(),
                &mut entropy,
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(AppError::Vault("Windows DPAPI CryptProtectData failed".into()));
        }
        let result =
            unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
        unsafe {
            LocalFree(output.pbData as _);
        }
        Ok(result)
    }

    pub fn unprotect(ciphertext: &[u8]) -> Result<Vec<u8>, AppError> {
        let mut input = CRYPT_INTEGER_BLOB {
            cbData: u32::try_from(ciphertext.len())
                .map_err(|_| AppError::Vault("Ciphertext too large".into()))?,
            pbData: ciphertext.as_ptr() as *mut u8,
        };
        let mut entropy = CRYPT_INTEGER_BLOB {
            cbData: ENTROPY.len() as u32,
            pbData: ENTROPY.as_ptr() as *mut u8,
        };
        let mut output = CRYPT_INTEGER_BLOB {
            cbData: 0,
            pbData: ptr::null_mut(),
        };

        let ok = unsafe {
            CryptUnprotectData(
                &mut input,
                ptr::null_mut(),
                &mut entropy,
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(AppError::Vault(
                "Windows DPAPI CryptUnprotectData failed".into(),
            ));
        }
        let result =
            unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
        unsafe {
            LocalFree(output.pbData as _);
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "snezhok-vault-test-{}-{}",
            name,
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn round_trips_encrypted_session_and_wipes_cleanly() {
        let dir = temp_dir("roundtrip");
        let vault = SessionVault::new(dir.clone()).unwrap();
        assert_eq!(vault.load().unwrap(), None);

        let sample = StoredSession {
            server_origin: "https://merchedits.xyz/chat".into(),
            user_id: "u-1".into(),
            username: "merch".into(),
            access_token: "access-secret-token".into(),
            refresh_token: "refresh-secret-token".into(),
            expires_at_ms: 1_900_000_000_000,
        };
        vault.save(&sample).unwrap();

        // Confirm plaintext token is never written directly to disk.
        let disk_text = fs::read_to_string(dir.join("session.vault.json")).unwrap();
        assert!(!disk_text.contains("refresh-secret-token"));
        assert!(!disk_text.contains("access-secret-token"));

        let loaded = vault.load().unwrap().unwrap();
        assert_eq!(loaded, sample);

        vault.clear().unwrap();
        assert_eq!(vault.load().unwrap(), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn recovers_gracefully_from_corrupt_vault_file() {
        let dir = temp_dir("corrupt");
        let vault = SessionVault::new(dir.clone()).unwrap();
        fs::write(dir.join("session.vault.json"), "not valid json").unwrap();
        assert_eq!(vault.load().unwrap(), None);
        assert!(!dir.join("session.vault.json").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
