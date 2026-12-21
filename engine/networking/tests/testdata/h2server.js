// Test-only HTTP/2 server: node h2server.js <port> <cert.pem> <key.pem> <inter.pem>
const http2 = require("node:http2");
const fs = require("node:fs");
const zlib = require("node:zlib");
const [port, cert, key, inter] = process.argv.slice(2);
process.on("uncaughtException", () => {});
const server = http2.createSecureServer({
  cert: fs.readFileSync(cert) + "\n" + fs.readFileSync(inter), key: fs.readFileSync(key), allowHTTP1: false,
  settings: { maxFrameSize: 16384 }, maxHeaderListPairs: 2000, maxHeaderListSize: 200000,
});
server.on("stream", (stream, h) => {
  const path = h[":path"];
  const send = (status, headers, body) => { stream.respond({ ":status": status, ...headers }); stream.end(body); };
  if (path === "/") return send(200, { "content-type": "text/html" }, `hello h2 | ${h[":scheme"]} ${h[":authority"]} cookie=${h.cookie || "none"} enc=${h["accept-encoding"]}`);
  if (path === "/big") return send(200, { "content-type": "text/plain" }, "x".repeat(400000));
  if (path === "/gz") return send(200, { "content-encoding": "gzip" }, zlib.gzipSync("zipped over h2"));
  if (path === "/bighdr") { const hs = {}; for (let i = 0; i < 40; i++) hs["x-pad-" + i] = "v".repeat(900 + i); return send(200, hs, "bighdr ok"); }
  if (path === "/cookies") return stream.respond({ ":status": 200, "set-cookie": ["a=1; Path=/", "b=2; Path=/"] }), stream.end("cookies");
  if (path === "/redir") return send(302, { location: "/" }, "");
  if (path === "/reset") return stream.close(http2.constants.NGHTTP2_INTERNAL_ERROR);
  if (path === "/goaway") { stream.session.goaway(); return stream.close(); }
  send(404, {}, "nope");
});
server.on("session", (s) => s.on("error", () => {}));
server.listen(Number(port), "127.0.0.1", () => console.log("ready"));
