use url::Url;

use crate::error::AppError;

pub const DEFAULT_SERVER_ORIGIN: &str = "https://chat.merchedits.xyz";

/// Normalized Snezhok server base supporting both root deployments
/// (`https://chat.merchedits.xyz`) and subpath deployments
/// (`https://merchedits.xyz/chat`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServerOrigin {
    origin: String,
    base_path: String,
}

impl ServerOrigin {
    pub fn parse(raw: &str) -> Result<Self, AppError> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("Server address cannot be empty".into()));
        }
        if trimmed.split('/').any(|seg| seg == "..") {
            return Err(AppError::Validation(
                "Server URL path must not contain parent segments".into(),
            ));
        }
        let parsed = Url::parse(trimmed)
            .map_err(|err| AppError::Validation(format!("Invalid server URL: {err}")))?;

        if !parsed.username().is_empty() || parsed.password().is_some() {
            return Err(AppError::Validation(
                "Server URL must not contain credentials".into(),
            ));
        }
        if parsed.query().is_some() || parsed.fragment().is_some() {
            return Err(AppError::Validation(
                "Server URL must not contain query parameters or fragments".into(),
            ));
        }

        let host = parsed
            .host_str()
            .ok_or_else(|| AppError::Validation("Server URL must contain a host".into()))?;
        let is_loopback = matches!(host, "localhost" | "127.0.0.1" | "::1");

        match parsed.scheme() {
            "https" => {}
            "http" if is_loopback => {}
            _ => {
                return Err(AppError::Validation(
                    "Server URL must use HTTPS (HTTP is allowed only for localhost)".into(),
                ));
            }
        }

        let raw_path = parsed.path();
        if raw_path.split('/').any(|seg| seg == "..") {
            return Err(AppError::Validation(
                "Server URL path must not contain parent segments".into(),
            ));
        }

        let base_path = raw_path.trim_end_matches('/').to_string();
        let origin = parsed.origin().ascii_serialization();
        Ok(Self { origin, base_path })
    }

    pub fn canonical(&self) -> String {
        if self.base_path.is_empty() {
            self.origin.clone()
        } else {
            format!("{}{}", self.origin, self.base_path)
        }
    }

    pub fn api_url(&self, path: &str) -> Result<Url, AppError> {
        let clean = path.trim_start_matches('/');
        let full = if clean.starts_with("api/") {
            format!("{}{}/{}", self.origin, self.base_path, clean)
        } else {
            format!("{}{}/api/v1/{}", self.origin, self.base_path, clean)
        };
        Url::parse(&full).map_err(|err| AppError::Validation(format!("Invalid API path: {err}")))
    }

    pub fn socket_path(&self) -> String {
        if self.base_path.is_empty() {
            "/socket.io".to_string()
        } else {
            format!("{}/socket.io", self.base_path)
        }
    }

    pub fn is_same_origin(&self, url: &Url) -> bool {
        url.origin().ascii_serialization() == self.origin
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_subpath_and_root_origins() {
        let sub = ServerOrigin::parse("https://merchedits.xyz/chat/").unwrap();
        assert_eq!(sub.canonical(), "https://merchedits.xyz/chat");
        assert_eq!(
            sub.api_url("uploads/init").unwrap().as_str(),
            "https://merchedits.xyz/chat/api/v1/uploads/init"
        );
        assert_eq!(sub.socket_path(), "/chat/socket.io");

        let root = ServerOrigin::parse("https://chat.merchedits.xyz/").unwrap();
        assert_eq!(root.canonical(), "https://chat.merchedits.xyz");
        assert_eq!(
            root.api_url("/api/v1/files/abc").unwrap().as_str(),
            "https://chat.merchedits.xyz/api/v1/files/abc"
        );
        assert_eq!(root.socket_path(), "/socket.io");
    }

    #[test]
    fn rejects_insecure_and_malformed_origins() {
        assert!(ServerOrigin::parse("http://merchedits.xyz/chat").is_err());
        assert!(ServerOrigin::parse("https://user:pass@merchedits.xyz/chat").is_err());
        assert!(ServerOrigin::parse("https://merchedits.xyz/chat?x=1").is_err());
        assert!(ServerOrigin::parse("https://merchedits.xyz/chat/../admin").is_err());
        assert!(ServerOrigin::parse("http://127.0.0.1:3000").is_ok());
    }
}
