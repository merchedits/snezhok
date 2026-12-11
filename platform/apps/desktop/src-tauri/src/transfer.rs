use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use parking_lot::Mutex;
use reqwest::header::{AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, RANGE};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::fs::{self, File, OpenOptions};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};

use crate::error::AppError;
use crate::origin::ServerOrigin;

pub const MAX_UPLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const DEFAULT_CHUNK_BYTES: usize = 4 * 1024 * 1024;
const MAX_CHUNK_RETRIES: usize = 5;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadRequest {
    pub transfer_id: String,
    pub server_origin: String,
    pub access_token: String,
    pub file_path: String,
    pub filename: Option<String>,
    pub mime_type: String,
    pub kind: String,
    pub quality: String,
    pub purpose: Option<String>,
    pub strip_location: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRequest {
    pub transfer_id: String,
    pub server_origin: String,
    pub access_token: String,
    pub url_path: String,
    pub destination_path: String,
    pub expected_sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgressEvent {
    pub transfer_id: String,
    pub direction: &'static str,
    pub phase: &'static str,
    pub bytes_done: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadResult {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InitUploadResponse {
    upload_id: String,
    #[serde(default)]
    chunk_bytes: Option<usize>,
}

pub struct TransferManager {
    client: Client,
    active: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl TransferManager {
    pub fn new() -> Result<Self, AppError> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(120))
            .pool_idle_timeout(Duration::from_secs(60))
            .user_agent(concat!("SnezhokDesktop/", env!("CARGO_PKG_VERSION")))
            .build()?;
        Ok(Self {
            client,
            active: Mutex::new(HashMap::new()),
        })
    }

    pub fn active_count(&self) -> usize {
        self.active.lock().len()
    }

    pub fn cancel(&self, transfer_id: &str) -> bool {
        if let Some(flag) = self.active.lock().get(transfer_id) {
            flag.store(true, Ordering::SeqCst);
            true
        } else {
            false
        }
    }

    fn register(&self, transfer_id: &str) -> TransferGuard<'_> {
        let flag = Arc::new(AtomicBool::new(false));
        self.active
            .lock()
            .insert(transfer_id.to_string(), flag.clone());
        TransferGuard {
            manager: self,
            transfer_id: transfer_id.to_string(),
            cancelled: flag,
        }
    }

    pub async fn upload_file<F>(
        &self,
        req: UploadRequest,
        mut on_progress: F,
    ) -> Result<Value, AppError>
    where
        F: FnMut(TransferProgressEvent),
    {
        let origin = ServerOrigin::parse(&req.server_origin)?;
        let path = PathBuf::from(&req.file_path);
        let meta = fs::metadata(&path).await?;
        if !meta.is_file() {
            return Err(AppError::Validation("Upload source must be a regular file".into()));
        }
        let total_bytes = meta.len();
        if total_bytes == 0 {
            return Err(AppError::Validation("Cannot upload an empty file".into()));
        }
        if total_bytes > MAX_UPLOAD_BYTES {
            return Err(AppError::Validation("File exceeds 2 GiB upload limit".into()));
        }

        let filename = req
            .filename
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                path.file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| "attachment.bin".into());

        let guard = self.register(&req.transfer_id);
        on_progress(TransferProgressEvent {
            transfer_id: req.transfer_id.clone(),
            direction: "upload",
            phase: "hashing",
            bytes_done: 0,
            total_bytes,
        });

        let sha256_hex = hash_file_streaming(&path, &guard.cancelled).await?;
        guard.check_cancelled()?;

        let init_url = origin.api_url("uploads/init")?;
        let init_body = json!({
            "filename": filename,
            "mimeType": req.mime_type,
            "bytes": total_bytes,
            "kind": req.kind,
            "quality": req.quality,
            "purpose": req.purpose.unwrap_or_else(|| "standard".into()),
            "stripLocation": req.strip_location.unwrap_or(true),
            "checksum": sha256_hex,
        });

        let init_res = self
            .client
            .post(init_url)
            .header(AUTHORIZATION, format!("Bearer {}", req.access_token))
            .json(&init_body)
            .send()
            .await?;

        if !init_res.status().is_success() {
            let status = init_res.status();
            let detail = init_res.text().await.unwrap_or_default();
            return Err(AppError::Network(format!(
                "Upload init failed ({status}): {detail}"
            )));
        }

        let init_data: InitUploadResponse = init_res.json().await?;
        let chunk_size = init_data
            .chunk_bytes
            .unwrap_or(DEFAULT_CHUNK_BYTES)
            .clamp(64 * 1024, 8 * 1024 * 1024);

        let chunk_url = origin.api_url(&format!("uploads/{}/chunk", init_data.upload_id))?;
        let status_url = origin.api_url(&format!("uploads/{}", init_data.upload_id))?;
        let complete_url = origin.api_url(&format!("uploads/{}/complete", init_data.upload_id))?;

        let mut file = File::open(&path).await?;
        let mut offset: u64 = 0;
        let mut buffer = vec![0u8; chunk_size];

        while offset < total_bytes {
            if guard.is_cancelled() {
                let _ = self
                    .client
                    .delete(status_url.clone())
                    .header(AUTHORIZATION, format!("Bearer {}", req.access_token))
                    .send()
                    .await;
                return Err(AppError::Cancelled);
            }

            file.seek(SeekFrom::Start(offset)).await?;
            let remaining = (total_bytes - offset) as usize;
            let to_read = remaining.min(chunk_size);
            let mut filled = 0usize;
            while filled < to_read {
                let n = file.read(&mut buffer[filled..to_read]).await?;
                if n == 0 {
                    break;
                }
                filled += n;
            }
            if filled == 0 {
                break;
            }

            let mut attempt = 0usize;
            loop {
                guard.check_cancelled()?;
                let chunk_bytes = buffer[..filled].to_vec();
                let res = self
                    .client
                    .patch(chunk_url.clone())
                    .header(AUTHORIZATION, format!("Bearer {}", req.access_token))
                    .header(CONTENT_TYPE, "application/offset+octet-stream")
                    .header("upload-offset", offset.to_string())
                    .header(CONTENT_LENGTH, filled.to_string())
                    .body(chunk_bytes)
                    .send()
                    .await;

                match res {
                    Ok(resp) if resp.status().is_success() => {
                        offset += filled as u64;
                        on_progress(TransferProgressEvent {
                            transfer_id: req.transfer_id.clone(),
                            direction: "upload",
                            phase: "uploading",
                            bytes_done: offset,
                            total_bytes,
                        });
                        break;
                    }
                    Ok(resp) if resp.status() == StatusCode::CONFLICT => {
                        // Authoritative offset reconciliation via HEAD.
                        if let Some(server_offset) = self
                            .fetch_remote_offset(&status_url, &req.access_token)
                            .await?
                        {
                            offset = server_offset.min(total_bytes);
                            break;
                        }
                        attempt += 1;
                    }
                    Ok(resp)
                        if resp.status().is_server_error()
                            || resp.status() == StatusCode::TOO_MANY_REQUESTS
                            || resp.status() == StatusCode::REQUEST_TIMEOUT =>
                    {
                        attempt += 1;
                        if attempt >= MAX_CHUNK_RETRIES {
                            return Err(AppError::Network(format!(
                                "Chunk upload failed after retries ({})",
                                resp.status()
                            )));
                        }
                        if let Some(server_offset) = self
                            .fetch_remote_offset(&status_url, &req.access_token)
                            .await
                            .ok()
                            .flatten()
                        {
                            offset = server_offset.min(total_bytes);
                            break;
                        }
                    }
                    Ok(resp) => {
                        let status = resp.status();
                        let detail = resp.text().await.unwrap_or_default();
                        return Err(AppError::Network(format!(
                            "Upload chunk rejected ({status}): {detail}"
                        )));
                    }
                    Err(err) => {
                        attempt += 1;
                        if attempt >= MAX_CHUNK_RETRIES {
                            return Err(AppError::Network(format!(
                                "Chunk upload network failure: {err}"
                            )));
                        }
                    }
                }

                tokio::time::sleep(Duration::from_millis(300 * (1u64 << attempt.min(4)))).await;
            }
        }

        on_progress(TransferProgressEvent {
            transfer_id: req.transfer_id.clone(),
            direction: "upload",
            phase: "completing",
            bytes_done: total_bytes,
            total_bytes,
        });

        let complete_res = self
            .client
            .post(complete_url)
            .header(AUTHORIZATION, format!("Bearer {}", req.access_token))
            .json(&json!({}))
            .send()
            .await?;

        if !complete_res.status().is_success() {
            let status = complete_res.status();
            let detail = complete_res.text().await.unwrap_or_default();
            return Err(AppError::Network(format!(
                "Upload completion failed ({status}): {detail}"
            )));
        }

        let attachment: Value = complete_res.json().await?;
        on_progress(TransferProgressEvent {
            transfer_id: req.transfer_id.clone(),
            direction: "upload",
            phase: "completed",
            bytes_done: total_bytes,
            total_bytes,
        });
        Ok(attachment)
    }

    pub async fn download_file<F>(
        &self,
        req: DownloadRequest,
        mut on_progress: F,
    ) -> Result<DownloadResult, AppError>
    where
        F: FnMut(TransferProgressEvent),
    {
        let origin = ServerOrigin::parse(&req.server_origin)?;
        let target_url = origin.api_url(&req.url_path)?;
        if !origin.is_same_origin(&target_url) {
            return Err(AppError::Validation(
                "Refusing to send auth token to a different origin".into(),
            ));
        }

        let dest = PathBuf::from(&req.destination_path);
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).await?;
        }
        let part_path = PathBuf::from(format!("{}.part", dest.display()));
        let guard = self.register(&req.transfer_id);

        let mut existing_bytes = fs::metadata(&part_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);

        let mut request = self
            .client
            .get(target_url)
            .header(AUTHORIZATION, format!("Bearer {}", req.access_token));
        if existing_bytes > 0 {
            request = request.header(RANGE, format!("bytes={existing_bytes}-"));
        }

        let mut resp = request.send().await?;
        let status = resp.status();
        if status == StatusCode::OK {
            // Server returned full file instead of partial; restart cleanly.
            existing_bytes = 0;
        } else if status != StatusCode::PARTIAL_CONTENT {
            return Err(AppError::Network(format!(
                "Download failed with HTTP {status}"
            )));
        }

        let remaining_len = resp.content_length().unwrap_or(0);
        let total_bytes = existing_bytes.saturating_add(remaining_len);

        let mut out = if existing_bytes > 0 {
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(&part_path)
                .await?
        } else {
            OpenOptions::new()
                .create(true)
                .write(true)
                .truncate(true)
                .open(&part_path)
                .await?
        };

        let mut written = existing_bytes;
        while let Some(chunk) = resp.chunk().await? {
            guard.check_cancelled()?;
            out.write_all(&chunk).await?;
            written += chunk.len() as u64;
            on_progress(TransferProgressEvent {
                transfer_id: req.transfer_id.clone(),
                direction: "download",
                phase: "downloading",
                bytes_done: written,
                total_bytes: total_bytes.max(written),
            });
        }
        out.flush().await?;
        out.sync_all().await?;
        drop(out);

        let sha256 = hash_file_streaming(&part_path, &guard.cancelled).await?;
        if let Some(expected) = req.expected_sha256.as_deref() {
            if !sha256.eq_ignore_ascii_case(expected.trim()) {
                let _ = fs::remove_file(&part_path).await;
                return Err(AppError::Network(
                    "Downloaded file failed SHA-256 verification".into(),
                ));
            }
        }

        fs::rename(&part_path, &dest).await?;
        on_progress(TransferProgressEvent {
            transfer_id: req.transfer_id.clone(),
            direction: "download",
            phase: "completed",
            bytes_done: written,
            total_bytes: written,
        });

        Ok(DownloadResult {
            path: dest.to_string_lossy().into_owned(),
            bytes: written,
            sha256,
        })
    }

    async fn fetch_remote_offset(
        &self,
        status_url: &url::Url,
        access_token: &str,
    ) -> Result<Option<u64>, AppError> {
        let resp = self
            .client
            .head(status_url.clone())
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(None);
        }
        let offset = resp
            .headers()
            .get("upload-offset")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok());
        Ok(offset)
    }
}

struct TransferGuard<'a> {
    manager: &'a TransferManager,
    transfer_id: String,
    cancelled: Arc<AtomicBool>,
}

impl<'a> TransferGuard<'a> {
    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    fn check_cancelled(&self) -> Result<(), AppError> {
        if self.is_cancelled() {
            Err(AppError::Cancelled)
        } else {
            Ok(())
        }
    }
}

impl Drop for TransferGuard<'_> {
    fn drop(&mut self) {
        self.manager.active.lock().remove(&self.transfer_id);
    }
}

async fn hash_file_streaming(path: &Path, cancelled: &AtomicBool) -> Result<String, AppError> {
    let mut file = File::open(path).await?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err(AppError::Cancelled);
        }
        let n = file.read(&mut buf).await?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    Ok(digest.iter().map(|b| format!("{b:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, BufReader};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn resumes_range_download_and_verifies_sha256() {
        let payload = b"Snezhok AAA native Rust streaming transfer payload 1234567890!";
        let expected_hash: String = Sha256::digest(payload)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            let mut reader = BufReader::new(&mut stream);
            let mut range_start = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).await.unwrap();
                if line == "\r\n" || line.is_empty() {
                    break;
                }
                if let Some(rest) = line.to_ascii_lowercase().strip_prefix("range: bytes=") {
                    if let Some((start_s, _)) = rest.trim().split_once('-') {
                        range_start = start_s.parse().unwrap_or(0);
                    }
                }
            }
            let slice = &payload[range_start..];
            let header = format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n",
                slice.len(),
                range_start,
                payload.len() - 1,
                payload.len()
            );
            stream.write_all(header.as_bytes()).await.unwrap();
            stream.write_all(slice).await.unwrap();
        });

        let dir = std::env::temp_dir().join(format!("snezhok-dl-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).await.unwrap();
        let dest = dir.join("clip.bin");
        let part = dir.join("clip.bin.part");
        // Seed first 16 bytes to prove Range resume.
        fs::write(&part, &payload[..16]).await.unwrap();

        let mgr = TransferManager::new().unwrap();
        let res = mgr
            .download_file(
                DownloadRequest {
                    transfer_id: "dl-1".into(),
                    server_origin: format!("http://{addr}"),
                    access_token: "tok".into(),
                    url_path: "/api/v1/files/test".into(),
                    destination_path: dest.to_string_lossy().into_owned(),
                    expected_sha256: Some(expected_hash.clone()),
                },
                |_| {},
            )
            .await
            .unwrap();

        server.await.unwrap();
        assert_eq!(res.bytes, payload.len() as u64);
        assert_eq!(res.sha256, expected_hash);
        assert_eq!(fs::read(&dest).await.unwrap(), payload);
        let _ = fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn uploads_in_chunks_with_head_offset_recovery() {
        let payload = vec![b'S'; 140 * 1024]; // > 64 KiB chunk to force multiple chunks
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        let server = tokio::spawn(async move {
            let mut received: Vec<u8> = Vec::new();
            let mut injected_conflict = false;
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut request_line = String::new();
                if reader.read_line(&mut request_line).await.unwrap() == 0 {
                    break;
                }
                let mut content_length = 0usize;
                let mut upload_offset = 0usize;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).await.unwrap();
                    if line == "\r\n" || line.is_empty() {
                        break;
                    }
                    let lower = line.to_ascii_lowercase();
                    if let Some(v) = lower.strip_prefix("content-length:") {
                        content_length = v.trim().parse().unwrap_or(0);
                    } else if let Some(v) = lower.strip_prefix("upload-offset:") {
                        upload_offset = v.trim().parse().unwrap_or(0);
                    }
                }
                let mut body = vec![0u8; content_length];
                if content_length > 0 {
                    reader.read_exact(&mut body).await.unwrap();
                }

                if request_line.starts_with("POST /api/v1/uploads/init ") {
                    let resp_body = r#"{"uploadId":"up-1","chunkBytes":65536}"#;
                    let resp = format!(
                        "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    stream.write_all(resp.as_bytes()).await.unwrap();
                } else if request_line.starts_with("PATCH /api/v1/uploads/up-1/chunk ") {
                    if !injected_conflict && upload_offset > 0 {
                        injected_conflict = true;
                        let resp = "HTTP/1.1 409 Conflict\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        stream.write_all(resp.as_bytes()).await.unwrap();
                    } else {
                        assert_eq!(upload_offset, received.len());
                        received.extend_from_slice(&body);
                        let resp = format!(
                            "HTTP/1.1 204 No Content\r\nupload-offset: {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                            received.len()
                        );
                        stream.write_all(resp.as_bytes()).await.unwrap();
                    }
                } else if request_line.starts_with("HEAD /api/v1/uploads/up-1 ") {
                    let resp = format!(
                        "HTTP/1.1 204 No Content\r\nupload-offset: {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                        received.len()
                    );
                    stream.write_all(resp.as_bytes()).await.unwrap();
                } else if request_line.starts_with("POST /api/v1/uploads/up-1/complete ") {
                    let resp_body = format!(r#"{{"id":"att-1","bytes":{}}}"#, received.len());
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    stream.write_all(resp.as_bytes()).await.unwrap();
                    break;
                }
            }
            received
        });

        let dir = std::env::temp_dir().join(format!("snezhok-up-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).await.unwrap();
        let src = dir.join("movie.mp4");
        fs::write(&src, &payload).await.unwrap();

        let mgr = TransferManager::new().unwrap();
        let mut progress_events = 0usize;
        let attachment = mgr
            .upload_file(
                UploadRequest {
                    transfer_id: "up-t1".into(),
                    server_origin: format!("http://{addr}"),
                    access_token: "tok".into(),
                    file_path: src.to_string_lossy().into_owned(),
                    filename: Some("movie.mp4".into()),
                    mime_type: "video/mp4".into(),
                    kind: "video".into(),
                    quality: "auto".into(),
                    purpose: Some("standard".into()),
                    strip_location: Some(true),
                },
                |_| {
                    progress_events += 1;
                },
            )
            .await
            .unwrap();

        let received = server.await.unwrap();
        assert_eq!(received.len(), payload.len());
        assert_eq!(attachment["id"], "att-1");
        assert!(progress_events >= 3);
        let _ = fs::remove_dir_all(&dir).await;
    }
}
