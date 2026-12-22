// SPDX-License-Identifier: GPL-3.0-or-later
// luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
// version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

//! `luno --keyring "Chrome Safe Storage"…` prints, as a JSON list, the keys a browser made from
//! Chrome has put into the person's own keyring on Linux, for bringing their passwords over when
//! they ask for it (`LunoChromeCrypto.sys.mjs`). The keyring may ask them to unlock it. Nothing
//! but such keys is ever looked up.

use std::process::ExitCode;

const SUFFIX: &str = " Safe Storage";

/// The names that may be asked for.
fn allowed(names: &[String]) -> Vec<String> {
    names
        .iter()
        .filter(|n| n.strip_suffix(SUFFIX).is_some_and(|b| !b.is_empty()))
        .cloned()
        .collect()
}

pub fn tell(names: &[String]) -> Result<ExitCode, String> {
    let names = allowed(names);
    // Someone may leave the keyring's question unanswered.
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || send.send(system::keys(&names)));
    let keys = receive
        .recv_timeout(std::time::Duration::from_secs(120))
        .map_err(|_| "the keyring did not answer")??;
    let list: Vec<String> = keys.iter().map(|k| crate::media::quote(k)).collect();
    println!("[{}]", list.join(","));
    Ok(ExitCode::SUCCESS)
}

#[cfg(not(all(unix, not(target_os = "macos"))))]
mod system {
    pub fn keys(_names: &[String]) -> Result<Vec<String>, String> {
        Ok(Vec::new())
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
mod system {
    use super::SUFFIX;
    use std::collections::HashMap;
    use zbus::blocking::{Connection, Proxy};
    use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value};

    const SECRETS: &str = "org.freedesktop.secrets";
    const SCHEMA: &str = "chrome_libsecret_os_crypt_password_v2";

    /// GNOME's keyring, and others that speak the same language.
    fn secret_service(bus: &Connection, names: &[String]) -> zbus::Result<Vec<String>> {
        let part = |path: OwnedObjectPath, interface: &'static str| {
            Proxy::new(bus, SECRETS, path, interface)
        };
        let service = Proxy::new(
            bus,
            SECRETS,
            "/org/freedesktop/secrets",
            "org.freedesktop.Secret.Service",
        )?;
        let (_, session): (OwnedValue, OwnedObjectPath) =
            service.call("OpenSession", &("plain", Value::from("")))?;
        let (open, locked): (Vec<OwnedObjectPath>, Vec<OwnedObjectPath>) =
            service.call("SearchItems", &(HashMap::from([("xdg:schema", SCHEMA)]),))?;
        let mut wanted = Vec::new();
        let mut closed = Vec::new();
        for (paths, list) in [(open, &mut wanted), (locked, &mut closed)] {
            for path in paths {
                let item = part(path.clone(), "org.freedesktop.Secret.Item")?;
                if names.contains(&item.get_property::<String>("Label")?) {
                    list.push(path);
                }
            }
        }
        if !closed.is_empty() {
            let (mut unlocked, prompt): (Vec<OwnedObjectPath>, OwnedObjectPath) =
                service.call("Unlock", &(&closed,))?;
            if prompt.as_str() != "/" {
                let prompt = part(prompt, "org.freedesktop.Secret.Prompt")?;
                let mut answers = prompt.receive_signal("Completed")?;
                prompt.call::<_, _, ()>("Prompt", &("",))?;
                let dismissed = answers
                    .next()
                    .and_then(|a| a.body().deserialize::<(bool, OwnedValue)>().ok())
                    .is_none_or(|(dismissed, _)| dismissed);
                if !dismissed {
                    unlocked = closed;
                }
            }
            wanted.append(&mut unlocked);
        }
        let mut keys = Vec::new();
        for path in wanted {
            let item = part(path, "org.freedesktop.Secret.Item")?;
            let ((_, _, secret, _),): ((OwnedObjectPath, Vec<u8>, Vec<u8>, String),) =
                item.call("GetSecret", &(&session,))?;
            keys.extend(String::from_utf8(secret));
        }
        Ok(keys)
    }

    /// KDE's wallet.
    fn wallet(bus: &Connection, version: u8, names: &[String]) -> zbus::Result<Vec<String>> {
        const ME: &str = "luno";
        let wallet = Proxy::new(
            bus,
            format!("org.kde.kwalletd{version}"),
            format!("/modules/kwalletd{version}"),
            "org.kde.KWallet",
        )?;
        let name: String = wallet.call("networkWallet", &())?;
        let handle: i32 = wallet.call("open", &(name, 0_i64, ME))?;
        let mut keys = Vec::new();
        if handle >= 0 {
            for name in names {
                let folder = name.replace(SUFFIX, " Keys");
                let key: String = wallet.call("readPassword", &(handle, folder, name, ME))?;
                if !key.is_empty() {
                    keys.push(key);
                }
            }
            wallet.call::<_, _, i32>("close", &(handle, false, ME))?;
        }
        Ok(keys)
    }

    pub fn keys(names: &[String]) -> Result<Vec<String>, String> {
        let bus = Connection::session().map_err(|e| format!("no session bus: {e}"))?;
        let mut all = secret_service(&bus, names).unwrap_or_default();
        for version in [6, 5] {
            if all.is_empty() {
                all = wallet(&bus, version, names).unwrap_or_default();
            }
        }
        Ok(all)
    }
}

#[cfg(test)]
mod tests {
    use super::allowed;

    #[test]
    fn only_the_keys_of_browsers() {
        let ask =
            |names: &[&str]| allowed(&names.iter().map(|n| n.to_string()).collect::<Vec<_>>());
        assert_eq!(ask(&["Chrome Safe Storage"]), ["Chrome Safe Storage"]);
        assert!(ask(&["Email password", " Safe Storage", ""]).is_empty());
    }
}
