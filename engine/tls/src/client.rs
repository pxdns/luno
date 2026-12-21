//! TLS 1.3 client (RFC 8446): X25519 key exchange, AES-GCM suites
//! (TLS_AES_128_GCM_SHA256, TLS_AES_256_GCM_SHA384), certificate chain
//! verification, ALPN http/1.1. No resumption, 0-RTT, client certificates,
//! HelloRetryRequest, KeyUpdate or ChaCha20 yet; unsupported messages abort
//! the connection rather than being ignored.

use crate::verify::{self, verify_signature};
use crate::x509::{Cert, KeyKind, SigAlg};
use luno_crypto::aes::Gcm;
use luno_crypto::hash::{Alg, expand_label, hkdf_extract, hmac};
use luno_crypto::x25519;
use std::io::{self, Read, Write};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TlsError(pub String);
impl std::fmt::Display for TlsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "TLS: {}", self.0)
    }
}
impl std::error::Error for TlsError {}
fn err<T>(m: impl Into<String>) -> Result<T, TlsError> {
    Err(TlsError(m.into()))
}
impl From<io::Error> for TlsError {
    fn from(e: io::Error) -> Self {
        TlsError(format!("I/O: {e}"))
    }
}

/// Random bytes from the OS. Unix: /dev/urandom. Elsewhere: SipHash keys
/// that std seeds from the OS RNG (an OS-keyed PRF, not a raw RNG).
pub fn random_bytes(n: usize) -> Vec<u8> {
    use std::fs::File;
    let mut out = vec![0u8; n];
    if let Ok(mut f) = File::open("/dev/urandom")
        && f.read_exact(&mut out).is_ok()
    {
        return out;
    }
    use std::hash::{BuildHasher, Hasher};
    for (i, chunk) in out.chunks_mut(8).enumerate() {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i as u64);
        chunk.copy_from_slice(&h.finish().to_le_bytes()[..chunk.len()]);
    }
    out
}

pub struct Config<'a> {
    pub anchors: &'a [Cert],
    pub now: i64,
    pub alpn: &'a [&'a str],
}

struct Dir {
    gcm: Gcm,
    iv: [u8; 12],
    seq: u64,
}

impl Dir {
    fn new(alg: Alg, key_len: usize, secret: &[u8]) -> Dir {
        let key = expand_label(alg, secret, "key", &[], key_len);
        let iv: [u8; 12] = expand_label(alg, secret, "iv", &[], 12).try_into().unwrap();
        Dir {
            gcm: Gcm::new(&key),
            iv,
            seq: 0,
        }
    }
    fn nonce(&self) -> [u8; 12] {
        let mut n = self.iv;
        for (i, b) in self.seq.to_be_bytes().iter().enumerate() {
            n[4 + i] ^= b;
        }
        n
    }
    fn seal(&mut self, ctype: u8, data: &[u8]) -> Vec<u8> {
        let mut inner = data.to_vec();
        inner.push(ctype);
        let len = (inner.len() + 16) as u16;
        let hdr = [0x17, 3, 3, (len >> 8) as u8, len as u8];
        let ct = self.gcm.seal(&self.nonce(), &hdr, &inner);
        self.seq += 1;
        let mut rec = hdr.to_vec();
        rec.extend(ct);
        rec
    }
    fn open(&mut self, hdr: &[u8; 5], body: &[u8]) -> Result<(u8, Vec<u8>), TlsError> {
        let mut pt = self
            .gcm
            .open(&self.nonce(), hdr, body)
            .map_err(|_| TlsError("record authentication failed".into()))?;
        self.seq += 1;
        while pt.last() == Some(&0) {
            pt.pop();
        }
        match pt.pop() {
            Some(t) => Ok((t, pt)),
            None => err("empty inner plaintext"),
        }
    }
}

pub struct TlsStream<S: Read + Write> {
    s: S,
    rd: Option<Dir>,
    wr: Option<Dir>,
    app_buf: Vec<u8>,
    app_pos: usize,
    hs_buf: Vec<u8>,
    closed: bool,
    pub alpn: Option<String>,
    pub suite: u16,
}

fn u16be(b: &[u8]) -> usize {
    ((b[0] as usize) << 8) | b[1] as usize
}

struct Cursor<'a>(&'a [u8]);
impl<'a> Cursor<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], TlsError> {
        if self.0.len() < n {
            return err("truncated message");
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Ok(a)
    }
    fn u8(&mut self) -> Result<usize, TlsError> {
        Ok(self.take(1)?[0] as usize)
    }
    fn u16(&mut self) -> Result<usize, TlsError> {
        Ok(u16be(self.take(2)?))
    }
    fn u24(&mut self) -> Result<usize, TlsError> {
        let b = self.take(3)?;
        Ok(((b[0] as usize) << 16) | ((b[1] as usize) << 8) | b[2] as usize)
    }
    fn vec16(&mut self) -> Result<&'a [u8], TlsError> {
        let n = self.u16()?;
        self.take(n)
    }
}

fn put16(v: &mut Vec<u8>, x: usize) {
    v.extend_from_slice(&(x as u16).to_be_bytes());
}

fn ext(v: &mut Vec<u8>, ty: u16, body: &[u8]) {
    v.extend_from_slice(&ty.to_be_bytes());
    put16(v, body.len());
    v.extend_from_slice(body);
}

fn client_hello(
    host: &str,
    random: &[u8],
    sid: &[u8],
    pubkey: &[u8; 32],
    alpn: &[&str],
) -> Vec<u8> {
    let mut exts = vec![];
    // server_name
    if !host.is_empty() && host.parse::<std::net::IpAddr>().is_err() {
        let mut sn = vec![0u8];
        put16(&mut sn, host.len());
        sn.extend_from_slice(host.as_bytes());
        let mut l = vec![];
        put16(&mut l, sn.len());
        l.extend(sn);
        ext(&mut exts, 0, &l);
    }
    ext(&mut exts, 10, &[0, 2, 0x00, 0x1d]); // supported_groups: x25519
    let sigs: [u16; 6] = [0x0403, 0x0503, 0x0804, 0x0805, 0x0401, 0x0501];
    let mut sa = vec![];
    put16(&mut sa, sigs.len() * 2);
    sigs.iter()
        .for_each(|s| sa.extend_from_slice(&s.to_be_bytes()));
    ext(&mut exts, 13, &sa);
    ext(&mut exts, 43, &[2, 3, 4]); // supported_versions: TLS 1.3
    let mut ks = vec![];
    put16(&mut ks, 36);
    ks.extend_from_slice(&[0x00, 0x1d, 0, 32]);
    ks.extend_from_slice(pubkey);
    ext(&mut exts, 51, &ks);
    if !alpn.is_empty() {
        let mut l = vec![];
        for p in alpn {
            l.push(p.len() as u8);
            l.extend_from_slice(p.as_bytes());
        }
        let mut b = vec![];
        put16(&mut b, l.len());
        b.extend(l);
        ext(&mut exts, 16, &b);
    }
    let mut body = vec![3, 3];
    body.extend_from_slice(random);
    body.push(sid.len() as u8);
    body.extend_from_slice(sid);
    put16(&mut body, 4);
    body.extend_from_slice(&[0x13, 0x01, 0x13, 0x02]);
    body.extend_from_slice(&[1, 0]); // compression: null only
    put16(&mut body, exts.len());
    body.extend(exts);
    let mut msg = vec![1, 0, (body.len() >> 8) as u8, body.len() as u8];
    msg.extend(body);
    msg
}

const HRR_RANDOM: [u8; 32] = [
    0xCF, 0x21, 0xAD, 0x74, 0xE5, 0x9A, 0x61, 0x11, 0xBE, 0x1D, 0x8C, 0x02, 0x1E, 0x65, 0xB8, 0x91,
    0xC2, 0xA2, 0x11, 0x16, 0x7A, 0xBB, 0x8C, 0x5E, 0x07, 0x9E, 0x09, 0xE2, 0xC8, 0xA8, 0x33, 0x9C,
];

fn read_record<S: Read>(s: &mut S) -> Result<([u8; 5], Vec<u8>), TlsError> {
    let mut hdr = [0u8; 5];
    s.read_exact(&mut hdr).map_err(|e| {
        if e.kind() == io::ErrorKind::UnexpectedEof {
            TlsError("connection closed without close_notify".into())
        } else {
            e.into()
        }
    })?;
    let len = u16be(&hdr[3..5]);
    if len > 16384 + 256 {
        return err("record too large");
    }
    if hdr[1] != 3 {
        return err("not a TLS record (is the server speaking TLS?)");
    }
    let mut body = vec![0u8; len];
    s.read_exact(&mut body)?;
    Ok((hdr, body))
}

impl<S: Read + Write> TlsStream<S> {
    pub fn connect(mut s: S, host: &str, cfg: &Config) -> Result<TlsStream<S>, TlsError> {
        let secret: [u8; 32] = random_bytes(32).try_into().unwrap();
        let public = x25519::public_key(&secret);
        let sid = random_bytes(32);
        let ch = client_hello(host, &random_bytes(32), &sid, &public, cfg.alpn);
        let mut transcript = ch.clone();
        let mut rec = vec![22, 3, 1];
        put16(&mut rec, ch.len());
        rec.extend(&ch);
        s.write_all(&rec)?;

        // ---- ServerHello (plaintext) ----
        let sh = loop {
            let (h, body) = read_record(&mut s)?;
            match h[0] {
                22 => break body,
                20 => continue,
                21 => return err(format!("server alert {:?}", body)),
                t => return err(format!("unexpected record type {t} before ServerHello")),
            }
        };
        if sh.len() < 4 || sh[0] != 2 {
            return err("expected ServerHello");
        }
        let mlen = ((sh[1] as usize) << 16) | ((sh[2] as usize) << 8) | sh[3] as usize;
        if sh.len() != 4 + mlen {
            return err("ServerHello length mismatch / coalesced messages");
        }
        transcript.extend_from_slice(&sh);
        let mut c = Cursor(&sh[4..]);
        if c.take(2)? != [3, 3] {
            return err("bad legacy_version");
        }
        let srandom = c.take(32)?;
        if srandom == HRR_RANDOM {
            return err("server requested HelloRetryRequest (unsupported)");
        }
        let n = c.u8()?;
        if c.take(n)? != sid.as_slice() {
            return err("session id not echoed");
        }
        let suite = c.u16()? as u16;
        if c.u8()? != 0 {
            return err("non-null compression");
        }
        let (alg, klen) = match suite {
            0x1301 => (Alg::Sha256, 16),
            0x1302 => (Alg::Sha384, 32),
            s => return err(format!("server chose unsupported cipher suite {s:#06x}")),
        };
        let mut exts = Cursor(c.vec16()?);
        let (mut version, mut share) = (None, None);
        while !exts.0.is_empty() {
            let ty = exts.u16()?;
            let body = exts.vec16()?;
            match ty {
                43 => version = Some(body.to_vec()),
                51 => share = Some(body.to_vec()),
                _ => return err(format!("unexpected ServerHello extension {ty}")),
            }
        }
        if version.as_deref() != Some(&[3, 4]) {
            return err("server did not negotiate TLS 1.3");
        }
        let share = share.ok_or_else(|| TlsError("no key_share".into()))?;
        if share.len() != 36 || share[..4] != [0x00, 0x1d, 0, 32] {
            return err("unsupported key_share group");
        }
        let peer: [u8; 32] = share[4..].try_into().unwrap();
        let shared = x25519::x25519(&secret, &peer);
        if shared == [0u8; 32] {
            return err("degenerate key share");
        }

        // ---- key schedule ----
        let hl = alg.out_len();
        let empty_hash = alg.digest(&[]);
        let early = hkdf_extract(alg, &[], &vec![0u8; hl]);
        let derived = expand_label(alg, &early, "derived", &empty_hash, hl);
        let hs = hkdf_extract(alg, &derived, &shared);
        let th = alg.digest(&transcript);
        let c_hs = expand_label(alg, &hs, "c hs traffic", &th, hl);
        let s_hs = expand_label(alg, &hs, "s hs traffic", &th, hl);
        let mut rd = Dir::new(alg, klen, &s_hs);
        let mut wr = Dir::new(alg, klen, &c_hs);

        let mut st = TlsStream {
            s,
            rd: None,
            wr: None,
            app_buf: vec![],
            app_pos: 0,
            hs_buf: vec![],
            closed: false,
            alpn: None,
            suite,
        };

        // ---- encrypted server flight ----
        let next = |st: &mut TlsStream<S>, rd: &mut Dir| -> Result<(u8, Vec<u8>), TlsError> {
            loop {
                if st.hs_buf.len() >= 4 {
                    let l = ((st.hs_buf[1] as usize) << 16)
                        | ((st.hs_buf[2] as usize) << 8)
                        | st.hs_buf[3] as usize;
                    if st.hs_buf.len() >= 4 + l {
                        let m: Vec<u8> = st.hs_buf.drain(..4 + l).collect();
                        return Ok((m[0], m));
                    }
                }
                let (h, body) = read_record(&mut st.s)?;
                match h[0] {
                    20 => continue,
                    23 => {
                        let (t, pt) = rd.open(&h, &body)?;
                        match t {
                            22 => st.hs_buf.extend(pt),
                            21 => return err(format!("server alert {pt:?}")),
                            t => return err(format!("unexpected inner type {t} in handshake")),
                        }
                    }
                    21 => return err("server alert during handshake"),
                    t => return err(format!("unexpected record type {t}")),
                }
            }
        };

        let (t, m) = next(&mut st, &mut rd)?;
        if t != 8 {
            return err("expected EncryptedExtensions");
        }
        transcript.extend_from_slice(&m);
        let mut ee = Cursor(&m[4..]);
        let mut eexts = Cursor(ee.vec16()?);
        while !eexts.0.is_empty() {
            let ty = eexts.u16()?;
            let body = eexts.vec16()?;
            if ty == 16 {
                // ALPN: list(2) { len(1) name }
                let mut a = Cursor(body);
                let mut l = Cursor(a.vec16()?);
                let n = l.u8()?;
                let name = l.take(n)?;
                if !cfg.alpn.iter().any(|p| p.as_bytes() == name) {
                    return err("server selected an ALPN protocol we did not offer");
                }
                st.alpn = Some(String::from_utf8_lossy(name).into_owned());
            }
        }

        let (t, m) = next(&mut st, &mut rd)?;
        if t != 11 {
            return err("expected Certificate (client-auth/PSK unsupported)");
        }
        transcript.extend_from_slice(&m);
        let mut cc = Cursor(&m[4..]);
        let ctx = cc.u8()?;
        cc.take(ctx)?;
        let list_len = cc.u24()?;
        let mut list = Cursor(cc.take(list_len)?);
        let mut certs = vec![];
        while !list.0.is_empty() {
            let n = list.u24()?;
            let der = list.take(n)?;
            list.vec16()?; // per-cert extensions ignored (OCSP/SCT not checked)
            certs.push(Cert::parse(der).map_err(TlsError)?);
            if certs.len() > 10 {
                return err("certificate chain too long");
            }
        }
        if certs.is_empty() {
            return err("server sent no certificate");
        }
        verify::verify_server_chain(&certs[0], &certs[1..], cfg.anchors, host, cfg.now)
            .map_err(|e| TlsError(format!("certificate rejected: {e}")))?;

        let th_cert = alg.digest(&transcript);
        let (t, m) = next(&mut st, &mut rd)?;
        if t != 15 {
            return err("expected CertificateVerify");
        }
        let mut cv = Cursor(&m[4..]);
        let scheme = cv.u16()? as u16;
        let sig = cv.vec16()?;
        let (sa, ok_key) = match (scheme, &certs[0].key) {
            (0x0403, KeyKind::P256(_)) => (SigAlg::EcdsaSha256, true),
            (0x0503, KeyKind::P384(_)) => (SigAlg::EcdsaSha384, true),
            (0x0804, KeyKind::Rsa(_)) => (SigAlg::RsaPssSha256, true),
            (0x0805, KeyKind::Rsa(_)) => (SigAlg::RsaPssSha384, true),
            _ => (SigAlg::EcdsaSha256, false),
        };
        if !ok_key {
            return err(format!(
                "unsupported CertificateVerify scheme {scheme:#06x} for this key"
            ));
        }
        let mut signed = vec![0x20u8; 64];
        signed.extend_from_slice(b"TLS 1.3, server CertificateVerify\0");
        signed.extend_from_slice(&th_cert);
        if !verify_signature(&certs[0].key, sa, &signed, sig) {
            return err("CertificateVerify signature invalid");
        }
        transcript.extend_from_slice(&m);

        let th_cv = alg.digest(&transcript);
        let (t, m) = next(&mut st, &mut rd)?;
        if t != 20 {
            return err("expected Finished");
        }
        let fk = expand_label(alg, &s_hs, "finished", &[], hl);
        if !luno_crypto::ct_eq(&hmac(alg, &fk, &th_cv), &m[4..]) {
            return err("server Finished MAC invalid");
        }
        transcript.extend_from_slice(&m);
        if !st.hs_buf.is_empty() {
            return err("data after server Finished");
        }
        let th_fin = alg.digest(&transcript);

        // ---- client Finished + application keys ----
        st.s.write_all(&[20, 3, 3, 0, 1, 1])?; // compatibility CCS
        let cfk = expand_label(alg, &c_hs, "finished", &[], hl);
        let mac = hmac(alg, &cfk, &th_fin);
        let mut fin = vec![20, 0, 0, mac.len() as u8];
        fin.extend(mac);
        st.s.write_all(&wr.seal(22, &fin))?;

        let derived2 = expand_label(alg, &hs, "derived", &empty_hash, hl);
        let master = hkdf_extract(alg, &derived2, &vec![0u8; hl]);
        let c_ap = expand_label(alg, &master, "c ap traffic", &th_fin, hl);
        let s_ap = expand_label(alg, &master, "s ap traffic", &th_fin, hl);
        st.rd = Some(Dir::new(alg, klen, &s_ap));
        st.wr = Some(Dir::new(alg, klen, &c_ap));
        Ok(st)
    }

    pub fn get_ref(&self) -> &S {
        &self.s
    }
}

impl<S: Read + Write> Read for TlsStream<S> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        loop {
            if self.app_pos < self.app_buf.len() {
                let n = out.len().min(self.app_buf.len() - self.app_pos);
                out[..n].copy_from_slice(&self.app_buf[self.app_pos..self.app_pos + n]);
                self.app_pos += n;
                return Ok(n);
            }
            if self.closed || out.is_empty() {
                return Ok(0);
            }
            let (h, body) = read_record(&mut self.s).map_err(io::Error::other)?;
            if h[0] == 20 {
                continue;
            }
            if h[0] != 23 {
                return Err(io::Error::other(TlsError(format!(
                    "unexpected record type {}",
                    h[0]
                ))));
            }
            let rd = self.rd.as_mut().unwrap();
            let (t, pt) = rd.open(&h, &body).map_err(io::Error::other)?;
            match t {
                23 => {
                    self.app_buf = pt;
                    self.app_pos = 0;
                }
                21 => {
                    if pt.len() == 2 && pt[1] == 0 {
                        self.closed = true;
                        return Ok(0);
                    }
                    return Err(io::Error::other(TlsError(format!("alert {pt:?}"))));
                }
                22 => {
                    // Post-handshake: only NewSessionTicket is understood (ignored).
                    let mut b = &pt[..];
                    while b.len() >= 4 {
                        let l = ((b[1] as usize) << 16) | ((b[2] as usize) << 8) | b[3] as usize;
                        if b[0] != 4 || b.len() < 4 + l {
                            return Err(io::Error::other(TlsError(format!(
                                "unsupported post-handshake message {}",
                                b[0]
                            ))));
                        }
                        b = &b[4 + l..];
                    }
                }
                t => {
                    return Err(io::Error::other(TlsError(format!(
                        "unexpected inner type {t}"
                    ))));
                }
            }
        }
    }
}

impl<S: Read + Write> Write for TlsStream<S> {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let wr = self.wr.as_mut().unwrap();
        for chunk in data.chunks(16384) {
            let rec = wr.seal(23, chunk);
            self.s.write_all(&rec)?;
        }
        Ok(data.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        self.s.flush()
    }
}

/// Anchors from the platform's PEM bundle. `LUNO_CA_FILE` or `SSL_CERT_FILE`
/// override the search. Windows has no PEM bundle, so there it needs one of
/// those variables until a system-store loader exists.
pub fn load_system_anchors() -> Result<Vec<Cert>, String> {
    let mut paths: Vec<String> = vec![];
    for k in ["LUNO_CA_FILE", "SSL_CERT_FILE"] {
        if let Ok(v) = std::env::var(k) {
            paths.push(v);
        }
    }
    paths.extend(
        [
            "/etc/ssl/certs/ca-certificates.crt",
            "/etc/pki/tls/certs/ca-bundle.crt",
            "/etc/ssl/cert.pem",
            "/etc/ssl/ca-bundle.pem",
        ]
        .map(String::from),
    );
    for p in &paths {
        if let Ok(text) = std::fs::read_to_string(p) {
            let certs: Vec<Cert> = crate::pem::certificates(&text)
                .iter()
                .filter_map(|d| Cert::parse(d).ok())
                .collect();
            if !certs.is_empty() {
                return Ok(certs);
            }
        }
    }
    Err("no usable CA bundle found (set LUNO_CA_FILE to a PEM file)".into())
}

pub fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
