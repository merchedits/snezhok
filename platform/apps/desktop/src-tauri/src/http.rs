use std::collections::HashMap;
use std::time::Duration;

use base64::Engine;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, AUTHORIZATION, IF_NONE_MATCH, RANGE};
use reqwest::redirect::Policy;
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};
use tauri::http::{Request as TauriHttpRequest, Response as TauriHttpResponse, StatusCode};
use url::Url;

use crate::error::AppError;
use crate::origin::ServerOrigin;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopHttpRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    pub body_text: Option<String>,
    pub body_base64: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopHttpResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body_text: String,
}

pub struct DesktopHttpClient {
    client: Client,
}

impl DesktopHttpClient {
    pub fn new() -> Result<Self, AppError> {
        let client = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .pool_idle_timeout(Duration::from_secs(90))
            .user_agent(concat!("SnezhokDesktop/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| AppError::Network(format!("HTTP client init failed: {e}")))?;
        Ok(Self { client })
    }

    pub async fn send(
        &self,
        allowed_origin: &str,
        req: DesktopHttpRequest,
    ) -> Result<DesktopHttpResponse, AppError> {
        let origin = ServerOrigin::parse(allowed_origin)?;
        let parsed = Url::parse(&req.url)
            .map_err(|e| AppError::Validation(format!("Invalid request URL: {e}")))?;
        verify_same_origin(&origin, &parsed)?;

        let method = Method::from_bytes(req.method.trim().to_ascii_uppercase().as_bytes())
            .map_err(|_| AppError::Validation("Unsupported HTTP method".into()))?;

        let mut header_map = HeaderMap::new();
        for (k, v) in &req.headers {
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(v),
            ) {
                header_map.insert(name, val);
            }
        }

        let timeout = Duration::from_millis(req.timeout_ms.unwrap_or(25_000).clamp(1_000, 180_000));
        let mut builder = self
            .client
            .request(method, parsed)
            .headers(header_map)
            .timeout(timeout);

        if let Some(b64) = req.body_base64 {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(b64)
                .map_err(|_| AppError::Validation("Invalid base64 upload payload".into()))?;
            builder = builder.body(bytes);
        } else if let Some(text) = req.body_text {
            builder = builder.body(text);
        }

        let response = builder
            .send()
            .await
            .map_err(|e| AppError::Network(format!("Network request failed: {e}")))?;

        let status = response.status().as_u16();
        let mut out_headers = HashMap::new();
        for (name, value) in response.headers() {
            if let Ok(text) = value.to_str() {
                out_headers.insert(name.as_str().to_ascii_lowercase(), text.to_string());
            }
        }
        let body_text = response
            .text()
            .await
            .map_err(|e| AppError::Network(format!("Could not read response body: {e}")))?;

        Ok(DesktopHttpResponse {
            status,
            headers: out_headers,
            body_text,
        })
    }

    pub async fn proxy_media(
        &self,
        origin_str: &str,
        access_token: Option<&str>,
        request: &TauriHttpRequest<Vec<u8>>,
    ) -> TauriHttpResponse<Vec<u8>> {
        let upstream = match build_upstream_media_url(origin_str, request.uri()) {
            Ok(url) => url,
            Err(msg) => return error_response(StatusCode::BAD_REQUEST, &msg),
        };

        let mut builder = self.client.get(upstream).timeout(Duration::from_secs(60));
        if let Some(token) = access_token.filter(|t| !t.is_empty()) {
            builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        if let Some(range) = request.headers().get("range").and_then(|v| v.to_str().ok()) {
            builder = builder.header(RANGE, range);
        }
        if let Some(etag) = request
            .headers()
            .get("if-none-match")
            .and_then(|v| v.to_str().ok())
        {
            builder = builder.header(IF_NONE_MATCH, etag);
        }

        let res = match builder.send().await {
            Ok(r) => r,
            Err(_) => return error_response(StatusCode::BAD_GATEWAY, "Upstream media unavailable"),
        };

        let status = StatusCode::from_u16(res.status().as_u16()).unwrap_or(StatusCode::OK);
        let mut reply = TauriHttpResponse::builder()
            .status(status)
            .header("Access-Control-Allow-Origin", "*")
            .header("Cross-Origin-Resource-Policy", "cross-origin");

        for header_name in [
            "content-type",
            "content-range",
            "accept-ranges",
            "etag",
            "cache-control",
            "content-disposition",
        ] {
            if let Some(val) = res.headers().get(header_name).and_then(|v| v.to_str().ok()) {
                reply = reply.header(header_name, val);
            }
        }

        let bytes = res.bytes().await.map(|b| b.to_vec()).unwrap_or_default();
        reply
            .body(bytes)
            .unwrap_or_else(|_| error_response(StatusCode::INTERNAL_SERVER_ERROR, "Response error"))
    }
}

fn error_response(status: StatusCode, msg: &str) -> TauriHttpResponse<Vec<u8>> {
    TauriHttpResponse::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .header("Access-Control-Allow-Origin", "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_else(|_| TauriHttpResponse::new(Vec::new()))
}

fn verify_same_origin(origin: &ServerOrigin, target: &Url) -> Result<(), AppError> {
    let base = Url::parse(&origin.canonical())
        .map_err(|_| AppError::Validation("Configured origin is invalid".into()))?;
    if base.scheme() != target.scheme()
        || base.host_str() != target.host_str()
        || base.port_or_known_default() != target.port_or_known_default()
    {
        return Err(AppError::Validation(
            "Cross-origin request blocked by desktop security policy".into(),
        ));
    }
    Ok(())
}

pub fn build_upstream_media_url(
    origin_str: &str,
    uri: &tauri::http::Uri,
) -> Result<Url, String> {
    let origin = ServerOrigin::parse(origin_str).map_err(|e| e.to_string())?;
    let path = uri.path();
    if path.split('/').any(|seg| seg == "..") {
        return Err("Path traversal blocked".into());
    }
    let clean = path.strip_prefix('/').unwrap_or(path);
    if !clean.starts_with("api/v1/files/") {
        return Err("Only protected media files may be loaded through snezhok-media".into());
    }
    let mut full = format!("{}/{}", origin.canonical(), clean);
    if let Some(query) = uri.query() {
        full.push('?');
        full.push_str(query);
    }
    Url::parse(&full).map_err(|e| format!("Invalid media URL: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_media_paths_for_subpath_and_root_origins_and_blocks_traversal() {
        let uri: tauri::http::Uri = "/api/v1/files/abc-123?variant=thumb".parse().unwrap();
        let subpath = build_upstream_media_url("https://merchedits.xyz/chat", &uri).unwrap();
        assert_eq!(
            subpath.as_str(),
            "https://merchedits.xyz/chat/api/v1/files/abc-123?variant=thumb"
        );
        let root = build_upstream_media_url("https://chat.merchedits.xyz", &uri).unwrap();
        assert_eq!(
            root.as_str(),
            "https://chat.merchedits.xyz/api/v1/files/abc-123?variant=thumb"
        );

        let bad_uri: tauri::http::Uri = "/api/v1/auth/me".parse().unwrap();
        assert!(build_upstream_media_url("https://merchedits.xyz/chat", &bad_uri).is_err());

        let traversal: tauri::http::Uri = "/api/v1/files/../auth/me".parse().unwrap();
        assert!(build_upstream_media_url("https://merchedits.xyz/chat", &traversal).is_err());
    }
}
