use crate::error::AppError;

/// Native Windows Registry HKCU Run autostart (and XDG autostart on Linux).
pub fn is_enabled() -> Result<bool, AppError> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::is_enabled()
    }
    #[cfg(not(target_os = "windows"))]
    {
        unix_impl::is_enabled()
    }
}

pub fn set_enabled(enabled: bool) -> Result<bool, AppError> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::set_enabled(enabled)
    }
    #[cfg(not(target_os = "windows"))]
    {
        unix_impl::set_enabled(enabled)
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
        HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_SZ,
    };

    use crate::error::AppError;

    const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
    const VALUE_NAME: &str = "Snezhok";

    fn to_wide(s: &str) -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }

    pub fn is_enabled() -> Result<bool, AppError> {
        let subkey = to_wide(RUN_SUBKEY);
        let name = to_wide(VALUE_NAME);
        let mut hkey: HKEY = ptr::null_mut();
        let status = unsafe {
            RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey)
        };
        if status != ERROR_SUCCESS {
            return Ok(false);
        }
        let mut size: u32 = 0;
        let query = unsafe {
            RegQueryValueExW(
                hkey,
                name.as_ptr(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                &mut size,
            )
        };
        unsafe {
            RegCloseKey(hkey);
        }
        Ok(query == ERROR_SUCCESS && size > 0)
    }

    pub fn set_enabled(enabled: bool) -> Result<bool, AppError> {
        let subkey = to_wide(RUN_SUBKEY);
        let name = to_wide(VALUE_NAME);
        let mut hkey: HKEY = ptr::null_mut();
        let status = unsafe {
            RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_WRITE, &mut hkey)
        };
        if status != ERROR_SUCCESS {
            return Err(AppError::System(format!(
                "Failed to open Windows Run registry key (code {status})"
            )));
        }

        let res = if enabled {
            let exe = std::env::current_exe()?;
            let command = format!("\"{}\" --minimized", exe.display());
            let wide_cmd = to_wide(&command);
            let byte_len = (wide_cmd.len() * std::mem::size_of::<u16>()) as u32;
            let set_status = unsafe {
                RegSetValueExW(
                    hkey,
                    name.as_ptr(),
                    0,
                    REG_SZ,
                    wide_cmd.as_ptr() as *const u8,
                    byte_len,
                )
            };
            if set_status == ERROR_SUCCESS {
                Ok(true)
            } else {
                Err(AppError::System(format!(
                    "Failed to register Windows autostart (code {set_status})"
                )))
            }
        } else {
            let del_status = unsafe { RegDeleteValueW(hkey, name.as_ptr()) };
            if del_status == ERROR_SUCCESS || del_status == 2 {
                Ok(false)
            } else {
                Err(AppError::System(format!(
                    "Failed to remove Windows autostart (code {del_status})"
                )))
            }
        };

        unsafe {
            RegCloseKey(hkey);
        }
        res
    }
}

#[cfg(not(target_os = "windows"))]
mod unix_impl {
    use std::fs;
    use std::path::PathBuf;

    use crate::error::AppError;

    fn desktop_entry_path() -> Result<PathBuf, AppError> {
        let base = dirs::config_dir()
            .ok_or_else(|| AppError::System("Could not resolve config directory".into()))?;
        Ok(base.join("autostart").join("snezhok.desktop"))
    }

    pub fn is_enabled() -> Result<bool, AppError> {
        Ok(desktop_entry_path()?.exists())
    }

    pub fn set_enabled(enabled: bool) -> Result<bool, AppError> {
        let path = desktop_entry_path()?;
        if enabled {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            let exe = std::env::current_exe()?;
            let entry = format!(
                "[Desktop Entry]\nType=Application\nName=Snezhok\nExec=\"{}\" --minimized\nX-GNOME-Autostart-enabled=true\n",
                exe.display()
            );
            fs::write(&path, entry)?;
            Ok(true)
        } else {
            if path.exists() {
                fs::remove_file(&path)?;
            }
            Ok(false)
        }
    }
}
