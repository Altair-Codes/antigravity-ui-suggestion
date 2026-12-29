import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";

import {
  parseDatabaseUrl,
  maskDatabaseUrl,
  getSchemaDdl,
  openCloudDbClient,
  testCloudDbConnection,
  createCloudDbSyncManager
} from "../plugins/gravity-hub/sidecars/dashboard/db-cloud-sync.mjs";
import { initSuiteExtensions } from "../plugins/gravity-hub/sidecars/dashboard/suite-extensions.mjs";

function makeSampleOverview({
  date = "2026-12-28",
  hourKey = "2026-12-28 10:00",
  inTok = 10000,
  outTok = 2000,
  cacheRead = 50000,
  thinkTok = 500,
  cost = 0.25,
  requests = 5,
  projectName = "antigravity-ui-suggestion",
  projectPath = "/Users/dev/antigravity-ui-suggestion",
  email = "dev@gmail.com",
  convIds = ["conv-1", "conv-2"],
  modelId = "gemini-3-pro"
} = {}) {
  const totalTok = inTok + outTok + cacheRead;
  return {
    timeRangeSeries: [
      {
        date,
        inputTok: inTok,
        outTok,
        cacheRead,
        thinkTok,
        cost,
        requests,
        avgTps: 120,
        avgTtft: 1.4,
        latencyMs: 3200,
        conversationCount: convIds.length,
        effOutTok: outTok,
        effSec: 20,
        ttftSum: 7.0,
        ttftCount: 5,
        turnDurSum: 16.0,
        validTurnCount: 5,
        tpsHist: { "120": 3, "90": 2 },
        latencySamples: [
          { ttft: 1.2, totDur: 3.1, speed: 128, outTok: 400, modelId, modelName: "Gemini 3 Pro" }
        ]
      }
    ],
    hourlySeries: [
      {
        hourKey,
        inputTok: inTok,
        outTok,
        cacheRead,
        thinkTok,
        cost,
        requests,
        avgTps: 120,
        avgTtft: 1.4,
        latencyMs: 3200,
        effOutTok: outTok,
        effSec: 20,
        tpsHist: { "120": 2 }
      }
    ],
    dailyModelStats: {
      [date]: {
        [modelId]: {
          modelId,
          modelName: "Gemini 3 Pro",
          inTok,
          outTok,
          cacheRead,
          thinkTok,
          cost,
          requests,
          effOutTok: outTok,
          effSec: 20,
          ttftSec: 7.0,
          avgTps: 120,
          avgTtft: 1.4
        }
      }
    },
    hourlyModelStats: {
      [hourKey]: {
        [modelId]: {
          modelId,
          modelName: "Gemini 3 Pro",
          inTok,
          outTok,
          cacheRead,
          thinkTok,
          requests,
          effOutTok: outTok,
          effSec: 20,
          ttftSec: 7.0
        }
      }
    },
    dailyToolStats: {
      [date]: {
        read_file: 4
      }
    },
    projects: [
      {
        projectKey: projectPath,
        name: projectName,
        fullPath: projectPath,
        displayPath: projectName,
        badgeText: projectName,
        isWorkspace: true,
        conversationCount: convIds.length,
        tokenCount: totalTok,
        inputTok: inTok,
        outTok,
        cacheRead,
        requests
      }
    ],
    dailyProjectStats: {
      [date]: {
        [projectPath]: {
          name: projectName,
          fullPath: projectPath,
          displayPath: projectName,
          isWorkspace: true,
          inTok,
          outTok,
          cacheRead,
          thinkTok,
          cost,
          requests,
          conversationIds: convIds
        }
      }
    },
    dailyAccountStats: {
      [date]: {
        [email]: {
          account: email,
          inTok,
          outTok,
          cacheRead,
          thinkTok,
          cost,
          requests,
          conversationIds: convIds
        }
      }
    },
    accountDistribution: [
      {
        account: email,
        totalTokens: totalTok,
        cost,
        requests,
        conversationCount: convIds.length,
        isCurrent: true,
        planName: "Pro"
      }
    ],
    totalConversations: convIds.length
  };
}

test("parseDatabaseUrl and maskDatabaseUrl handle MySQL, PostgreSQL, SQLite, libSQL and redact secrets", () => {
  const m = parseDatabaseUrl("mysql://admin:Sup3r%21Secret@db.example.com:3307/ag_stats?ssl=true");
  assert.equal(m.dialect, "mysql");
  assert.equal(m.host, "db.example.com");
  assert.equal(m.port, 3307);
  assert.equal(m.user, "admin");
  assert.equal(m.password, "Sup3r!Secret");
  assert.equal(m.database, "ag_stats");
  assert.equal(m.ssl, true);
  const maskedMysql = maskDatabaseUrl("mysql://admin:Sup3r%21Secret@db.example.com:3307/ag_stats?ssl=true");
  assert.ok(!maskedMysql.includes("Sup3r") && !maskedMysql.includes("Secret"), "masked URL must never contain password");
  assert.ok(maskedMysql.includes("db.example.com:3307/ag_stats"));

  const pg = parseDatabaseUrl("postgresql://pguser:p@ss@127.0.0.1:5432/metrics?sslmode=disable");
  assert.equal(pg.dialect, "postgres");
  assert.equal(pg.sslmode, "disable");
  assert.equal(pg.database, "metrics");

  const sq1 = parseDatabaseUrl("sqlite:///tmp/ag-stats.db");
  assert.equal(sq1.dialect, "sqlite");
  assert.equal(sq1.filePath, "/tmp/ag-stats.db");

  const sq2 = parseDatabaseUrl("/var/tmp/shared-ag.db");
  assert.equal(sq2.dialect, "sqlite");
  assert.equal(sq2.filePath, "/var/tmp/shared-ag.db");

  const ls = parseDatabaseUrl("libsql://my-db-org.turso.io?authToken=tok_secret_123");
  assert.equal(ls.dialect, "libsql");
  assert.equal(ls.authToken, "tok_secret_123");
  const maskedLs = maskDatabaseUrl("libsql://my-db-org.turso.io?authToken=tok_secret_123");
  assert.ok(!maskedLs.includes("tok_secret_123"), "masked libSQL URL must redact authToken");

  assert.equal(parseDatabaseUrl(""), null);
  assert.throws(() => parseDatabaseUrl("ftp://example.com/db"), /不支持/);
});

// Helper: Mock MySQL v10 Server supporting mysql_native_password and caching_sha2_password (fast & RSA-OAEP)
async function startMockMysqlServer({ authMode = "native", expectedPassword = "secret" } = {}) {
  const scramble = Buffer.from("12345678901234567890", "ascii");
  const rsaPair = authMode === "sha2_rsa"
    ? crypto.generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } })
    : null;
  const queries = [];
  let authVerified = false;

  const writePkt = (sock, payload, seq) => {
    const hdr = Buffer.alloc(4);
    hdr[0] = payload.length & 0xff;
    hdr[1] = (payload.length >> 8) & 0xff;
    hdr[2] = (payload.length >> 16) & 0xff;
    hdr[3] = seq & 0xff;
    sock.write(Buffer.concat([hdr, payload]));
  };

  const lenEncStr = (s) => {
    const b = Buffer.from(String(s), "utf8");
    return Buffer.concat([Buffer.from([b.length]), b]);
  };

  const server = net.createServer((sock) => {
    const pluginName = authMode === "native" ? "mysql_native_password" : "caching_sha2_password";
    const capFlags = 0x00080000 | 0x00008000 | 0x00000200 | 0x00000008 | 0x00000001 | 0x01000000; // PLUGIN_AUTH + SECURE + 41 + DB + LONG + DEPRECATE_EOF
    const hsParts = [
      Buffer.from([10]),
      Buffer.from("8.0.36-mock\0", "utf8"),
      Buffer.from([1, 0, 0, 0]),
      scramble.subarray(0, 8),
      Buffer.from([0x00]),
      Buffer.from([capFlags & 0xff, (capFlags >> 8) & 0xff]),
      Buffer.from([45]),
      Buffer.from([2, 0]),
      Buffer.from([(capFlags >> 16) & 0xff, (capFlags >> 24) & 0xff]),
      Buffer.from([21]),
      Buffer.alloc(10),
      Buffer.concat([scramble.subarray(8, 20), Buffer.from([0x00])]),
      Buffer.from(`${pluginName}\0`, "utf8")
    ];
    writePkt(sock, Buffer.concat(hsParts), 0);

    let buf = Buffer.alloc(0);
    let stage = "handshake";

    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 4) {
        const len = buf[0] | (buf[1] << 8) | (buf[2] << 16);
        const seq = buf[3];
        if (buf.length < 4 + len) break;
        const payload = buf.subarray(4, 4 + len);
        buf = buf.subarray(4 + len);

        if (stage === "handshake") {
          if (authMode === "native") {
            const s1 = crypto.createHash("sha1").update(expectedPassword).digest();
            const s2 = crypto.createHash("sha1").update(s1).digest();
            const s3 = crypto.createHash("sha1").update(Buffer.concat([scramble, s2])).digest();
            const expectedResp = Buffer.alloc(20);
            for (let i = 0; i < 20; i++) expectedResp[i] = s1[i] ^ s3[i];
            if (payload.includes(expectedResp)) {
              authVerified = true;
              stage = "ready";
              writePkt(sock, Buffer.from([0x00, 0, 0, 2, 0, 0, 0]), seq + 1);
            } else {
              writePkt(sock, Buffer.from([0xff, 0x15, 0x04, ...Buffer.from("#28000Access denied")]), seq + 1);
            }
          } else if (authMode === "sha2_fast") {
            const s1 = crypto.createHash("sha256").update(expectedPassword).digest();
            const s2 = crypto.createHash("sha256").update(s1).digest();
            const s3 = crypto.createHash("sha256").update(Buffer.concat([s2, scramble])).digest();
            const expectedResp = Buffer.alloc(32);
            for (let i = 0; i < 32; i++) expectedResp[i] = s1[i] ^ s3[i];
            if (payload.includes(expectedResp)) {
              authVerified = true;
              stage = "ready";
              writePkt(sock, Buffer.from([0x01, 0x03]), seq + 1);
              writePkt(sock, Buffer.from([0x00, 0, 0, 2, 0, 0, 0]), seq + 2);
            } else {
              writePkt(sock, Buffer.from([0xff, 0x15, 0x04, ...Buffer.from("#28000Bad sha2 fast")]), seq + 1);
            }
          } else if (authMode === "sha2_rsa") {
            stage = "wait_key_req";
            writePkt(sock, Buffer.from([0x01, 0x04]), seq + 1);
          }
        } else if (stage === "wait_key_req") {
          assert.equal(payload[0], 0x02);
          stage = "wait_rsa_pwd";
          writePkt(sock, Buffer.concat([Buffer.from([0x01]), Buffer.from(rsaPair.publicKey, "utf8")]), seq + 1);
        } else if (stage === "wait_rsa_pwd") {
          const decrypted = crypto.privateDecrypt(
            { key: rsaPair.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
            payload
          );
          const unxored = Buffer.alloc(decrypted.length);
          for (let i = 0; i < decrypted.length; i++) unxored[i] = decrypted[i] ^ scramble[i % scramble.length];
          const gotPwd = unxored.subarray(0, unxored.indexOf(0x00)).toString("utf8");
          if (gotPwd === expectedPassword) {
            authVerified = true;
            stage = "ready";
            writePkt(sock, Buffer.from([0x00, 0, 0, 2, 0, 0, 0]), seq + 1);
          } else {
            writePkt(sock, Buffer.from([0xff, 0x15, 0x04, ...Buffer.from("#28000Bad RSA pwd")]), seq + 1);
          }
        } else if (stage === "ready") {
          if (payload[0] === 0x01) {
            sock.end();
            return;
          }
          if (payload[0] === 0x03) {
            const sql = payload.subarray(1).toString("utf8");
            queries.push(sql);
            if (/^\s*SELECT\s+1\s+AS\s+ok/i.test(sql)) {
              writePkt(sock, Buffer.from([1]), seq + 1);
              const colDef = Buffer.concat([
                lenEncStr("def"), lenEncStr(""), lenEncStr(""), lenEncStr(""),
                lenEncStr("ok"), lenEncStr("ok"), Buffer.from([0x0c, 33, 0, 1, 0, 0, 0, 0x03, 0, 0, 0, 0, 0])
              ]);
              writePkt(sock, colDef, seq + 2);
              writePkt(sock, lenEncStr("1"), seq + 3);
              writePkt(sock, Buffer.from([0xfe, 0, 0, 2, 0, 0, 0]), seq + 4);
            } else {
              writePkt(sock, Buffer.from([0x00, 0, 0, 2, 0, 0, 0]), seq + 1);
            }
          }
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    port,
    queries,
    isAuthVerified: () => authVerified,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("Pure MySQL v10 driver handles mysql_native_password, caching_sha2_password fast & RSA-OAEP auth", async () => {
  for (const mode of ["native", "sha2_fast", "sha2_rsa"]) {
    const srv = await startMockMysqlServer({ authMode: mode, expectedPassword: "My#Pass99" });
    try {
      const cfg = parseDatabaseUrl(`mysql://tester:My%23Pass99@127.0.0.1:${srv.port}/ag_db`);
      const res = await testCloudDbConnection(cfg);
      assert.equal(res.ok, true, `MySQL ${mode} testCloudDbConnection must succeed`);
      assert.equal(res.dialect, "mysql");
      assert.equal(res.serverVersion, "8.0.36-mock");
      assert.equal(srv.isAuthVerified(), true, `MySQL ${mode} server must verify client auth`);
      assert.ok(srv.queries.some((q) => q.includes("CREATE TABLE IF NOT EXISTS")), `MySQL ${mode} must execute DDL`);
      assert.ok(srv.queries.some((q) => /SELECT 1 AS ok/i.test(q)), `MySQL ${mode} must execute SELECT 1`);
    } finally {
      await srv.close();
    }
  }
});

// Helper: Mock PostgreSQL v3.0 Server supporting MD5 and SCRAM-SHA-256
async function startMockPgServer({ authMode = "scram", expectedPassword = "pg#secret" } = {}) {
  const queries = [];
  let authVerified = false;

  const pgMsg = (type, body) => {
    const out = Buffer.alloc(5 + body.length);
    out[0] = type.charCodeAt(0);
    out.writeInt32BE(4 + body.length, 1);
    body.copy(out, 5);
    return out;
  };

  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let stage = "startup";
    const md5Salt = Buffer.from([0x11, 0x22, 0x33, 0x44]);
    let scramCtx = null;

    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (true) {
        if (stage === "startup") {
          if (buf.length < 8) break;
          const len = buf.readInt32BE(0);
          if (buf.length < len) break;
          const code = buf.readInt32BE(4);
          const pkt = buf.subarray(0, len);
          buf = buf.subarray(len);
          if (code === 80877103) {
            // SSLRequest -> decline ('N')
            sock.write(Buffer.from("N", "ascii"));
            continue;
          }
          assert.equal(code, 196608, "PostgreSQL startup must use Protocol v3.0");
          if (authMode === "md5") {
            stage = "wait_md5";
            const b = Buffer.alloc(8);
            b.writeInt32BE(5, 0);
            md5Salt.copy(b, 4);
            sock.write(pgMsg("R", b));
          } else {
            stage = "wait_scram_first";
            const mechs = Buffer.from("SCRAM-SHA-256\0\0", "utf8");
            const b = Buffer.alloc(4 + mechs.length);
            b.writeInt32BE(10, 0);
            mechs.copy(b, 4);
            sock.write(pgMsg("R", b));
          }
          void pkt;
          continue;
        }

        if (buf.length < 5) break;
        const type = String.fromCharCode(buf[0]);
        const len = buf.readInt32BE(1) - 4;
        if (buf.length < 5 + len) break;
        const payload = buf.subarray(5, 5 + len);
        buf = buf.subarray(5 + len);

        if (stage === "wait_md5" && type === "p") {
          const got = payload.subarray(0, payload.indexOf(0x00)).toString("utf8");
          const inner = crypto.createHash("md5").update(`${expectedPassword}pguser`).digest("hex");
          const expected = `md5${crypto.createHash("md5").update(Buffer.concat([Buffer.from(inner), md5Salt])).digest("hex")}`;
          assert.equal(got, expected);
          authVerified = true;
          stage = "ready";
          sock.write(pgMsg("R", Buffer.from([0, 0, 0, 0])));
          sock.write(pgMsg("S", Buffer.from("server_version\x0016.4-mock\x00", "utf8")));
          sock.write(pgMsg("Z", Buffer.from("I", "ascii")));
        } else if (stage === "wait_scram_first" && type === "p") {
          const nul = payload.indexOf(0x00);
          const mech = payload.subarray(0, nul).toString("utf8");
          assert.equal(mech, "SCRAM-SHA-256");
          const firstLen = payload.readInt32BE(nul + 1);
          const clientFirst = payload.subarray(nul + 5, nul + 5 + firstLen).toString("utf8");
          const clientFirstBare = clientFirst.replace(/^n,,/, "");
          const cNonce = clientFirstBare.match(/r=([^,]+)/)[1];
          const sNonce = `${cNonce}serverNonceXYZ`;
          const salt = Buffer.from("testsalt12345678", "utf8");
          const iter = 4096;
          const serverFirst = `r=${sNonce},s=${salt.toString("base64")},i=${iter}`;
          scramCtx = { clientFirstBare, serverFirst, sNonce, salt, iter };
          stage = "wait_scram_final";
          const b = Buffer.alloc(4 + Buffer.byteLength(serverFirst));
          b.writeInt32BE(11, 0);
          Buffer.from(serverFirst, "utf8").copy(b, 4);
          sock.write(pgMsg("R", b));
        } else if (stage === "wait_scram_final" && type === "p") {
          const clientFinal = payload.toString("utf8");
          const pIdx = clientFinal.lastIndexOf(",p=");
          const withoutProof = clientFinal.slice(0, pIdx);
          const gotProof = Buffer.from(clientFinal.slice(pIdx + 3), "base64");
          const salted = crypto.pbkdf2Sync(Buffer.from(expectedPassword, "utf8"), scramCtx.salt, scramCtx.iter, 32, "sha256");
          const clientKey = crypto.createHmac("sha256", salted).update("Client Key").digest();
          const storedKey = crypto.createHash("sha256").update(clientKey).digest();
          const authMsg = `${scramCtx.clientFirstBare},${scramCtx.serverFirst},${withoutProof}`;
          const clientSig = crypto.createHmac("sha256", storedKey).update(authMsg, "utf8").digest();
          const expectedProof = Buffer.alloc(32);
          for (let i = 0; i < 32; i++) expectedProof[i] = clientKey[i] ^ clientSig[i];
          assert.deepEqual(gotProof, expectedProof, "SCRAM-SHA-256 client proof must match");
          const serverKey = crypto.createHmac("sha256", salted).update("Server Key").digest();
          const serverSig = crypto.createHmac("sha256", serverKey).update(authMsg, "utf8").digest("base64");
          authVerified = true;
          stage = "ready";
          const sf = `v=${serverSig}`;
          const sfBuf = Buffer.alloc(4 + Buffer.byteLength(sf));
          sfBuf.writeInt32BE(12, 0);
          Buffer.from(sf, "utf8").copy(sfBuf, 4);
          sock.write(pgMsg("R", sfBuf));
          sock.write(pgMsg("R", Buffer.from([0, 0, 0, 0])));
          sock.write(pgMsg("S", Buffer.from("server_version\x0016.4-mock\x00", "utf8")));
          sock.write(pgMsg("Z", Buffer.from("I", "ascii")));
        } else if (stage === "ready") {
          if (type === "X") {
            sock.end();
            return;
          }
          if (type === "Q") {
            const sql = payload.subarray(0, payload.indexOf(0x00)).toString("utf8");
            queries.push(sql);
            if (/SELECT 1 AS ok/i.test(sql)) {
              const colName = Buffer.from("ok\0", "utf8");
              const tBody = Buffer.alloc(2 + colName.length + 18);
              tBody.writeInt16BE(1, 0);
              colName.copy(tBody, 2);
              sock.write(pgMsg("T", tBody));
              const dBody = Buffer.alloc(2 + 4 + 1);
              dBody.writeInt16BE(1, 0);
              dBody.writeInt32BE(1, 2);
              dBody[6] = "1".charCodeAt(0);
              sock.write(pgMsg("D", dBody));
              sock.write(pgMsg("C", Buffer.from("SELECT 1\0", "utf8")));
              sock.write(pgMsg("Z", Buffer.from("I", "ascii")));
            } else {
              sock.write(pgMsg("C", Buffer.from("OK\0", "utf8")));
              sock.write(pgMsg("Z", Buffer.from("I", "ascii")));
            }
          }
        }
      }
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    port,
    queries,
    isAuthVerified: () => authVerified,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test("Pure PostgreSQL v3.0 driver handles MD5 and SCRAM-SHA-256 auth & query roundtrip", async () => {
  for (const mode of ["md5", "scram"]) {
    const srv = await startMockPgServer({ authMode: mode, expectedPassword: "pg#secret" });
    try {
      const cfg = parseDatabaseUrl(`postgresql://pguser:pg%23secret@127.0.0.1:${srv.port}/ag_db?sslmode=prefer`);
      const res = await testCloudDbConnection(cfg);
      assert.equal(res.ok, true, `PostgreSQL ${mode} testCloudDbConnection must succeed`);
      assert.equal(res.dialect, "postgres");
      assert.equal(res.serverVersion, "16.4-mock");
      assert.equal(srv.isAuthVerified(), true, `PostgreSQL ${mode} server must verify client auth`);
      assert.ok(srv.queries.some((q) => q.includes("CREATE TABLE IF NOT EXISTS")));
      const client = await openCloudDbClient(cfg);
      const rows = await client.query("SELECT 1 AS ok");
      await client.close();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].ok, "1");
    } finally {
      await srv.close();
    }
  }
});

test("Real SQLite multi-machine sync is strictly idempotent, merges projects/accounts cleanly, isolates 0600 secrets, and degrades offline", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-cloud-db-e2e-"));
  const sharedDbPath = path.join(tmpRoot, "shared-cloud.db");
  const macDataDir = path.join(tmpRoot, "mac-data");
  const winDataDir = path.join(tmpRoot, "win-data");
  fs.mkdirSync(macDataDir, { recursive: true });
  fs.mkdirSync(winDataDir, { recursive: true });

  const macOverview = makeSampleOverview({
    date: "2026-12-28",
    hourKey: "2026-12-28 09:00",
    inTok: 12000,
    outTok: 3000,
    cacheRead: 60000,
    cost: 0.3,
    requests: 6,
    projectName: "antigravity-ui-suggestion",
    projectPath: "/Users/songh/antigravity-ui-suggestion",
    email: "shared@gmail.com",
    convIds: ["conv-shared", "conv-mac-only"]
  });
  const winOverview = makeSampleOverview({
    date: "2026-12-28",
    hourKey: "2026-12-28 21:00",
    inTok: 8000,
    outTok: 2000,
    cacheRead: 40000,
    cost: 0.2,
    requests: 4,
    projectName: "antigravity-ui-suggestion",
    projectPath: "D:\\work\\antigravity-ui-suggestion",
    email: "shared@gmail.com",
    convIds: ["conv-shared", "conv-win-only"]
  });

  const macMgr = createCloudDbSyncManager({
    dataDir: macDataDir,
    appVersion: "2.2.45",
    getLocalOverview: () => macOverview,
    disableAutoTimer: true
  });
  const winMgr = createCloudDbSyncManager({
    dataDir: winDataDir,
    appVersion: "2.2.45",
    getLocalOverview: () => winOverview,
    disableAutoTimer: true
  });

  try {
    macMgr.saveConfig({ machineName: "公司 Mac", databaseUrl: sharedDbPath });
    winMgr.saveConfig({ machineName: "家里 PC", databaseUrl: `sqlite://${sharedDbPath}` });

    // 验证 0600 权限隔离
    if (process.platform !== "win32") {
      const st = fs.statSync(path.join(macDataDir, "cloud-db-secret.json"));
      assert.equal(st.mode & 0o777, 0o600, "cloud-db-secret.json must be chmod 0600");
    }

    // 两台机器各自同步 3 次，验证严格幂等（零重复叠加）
    for (let i = 0; i < 3; i++) {
      const r1 = await macMgr.syncNow();
      assert.equal(r1.ok, true, `mac sync #${i + 1} failed: ${r1.error}`);
      const r2 = await winMgr.syncNow();
      assert.equal(r2.ok, true, `win sync #${i + 1} failed: ${r2.error}`);
    }
    const finalSync = await macMgr.syncNow();
    assert.equal(finalSync.ok, true);
    assert.equal(finalSync.machineCount, 2);

    const mergedRes = macMgr.getMergedOverview({ scope: "merged" });
    assert.equal(mergedRes.ok, true);
    assert.equal(mergedRes.hasCloudData, true);
    const data = mergedRes.data;
    assert.equal(data.timeRangeSeries.length, 1);
    const day = data.timeRangeSeries[0];
    assert.equal(day.inputTok, 20000, "inputTok must equal 12000 + 8000 with zero double-counting");
    assert.equal(day.outTok, 5000);
    assert.equal(day.cacheRead, 100000);
    assert.equal(day.requests, 10);
    assert.equal(day.latencySamples.length, 2, "latency scatter samples from both machines must merge");
    assert.equal(day.latencySamples[0].speed, 128, "latency scatter sample speed must be preserved");
    assert.equal(day.latencySamples[0].outTok, 400, "latency scatter sample outTok must be preserved");
    assert.equal(data.hourlySeries.length, 2, "two distinct hourly buckets preserved");
    assert.equal(Object.keys(data.hourlyModelStats).length, 2, "hourlyModelStats for speed trends preserved");
    assert.equal(data.dailyToolStats["2026-12-28"].read_file, 8, "dailyToolStats from both machines must sum to 4 + 4");
    assert.equal(data.dailyModelStats["2026-12-28"]["gemini-3-pro"].effOutTok, 5000, "model speed trends effOutTok must sum");

    // 同名项目跨 macOS/Windows 路径合并为一个项目且 conversationIds Set 去重（3 个独立会话），全量历史 projects 同步生成
    const projEntries = Object.values(data.dailyProjectStats["2026-12-28"]);
    assert.equal(projEntries.length, 1, "same normalized project name across Mac & Win must merge");
    assert.equal(projEntries[0].inTok, 20000);
    assert.equal(projEntries[0].conversationIds.length, 3, "conv-shared must be deduplicated via Set union");
    assert.equal(data.projects.length, 1, "all-time merged projects array must be populated for Projects Distribution chart");
    assert.equal(data.projects[0].tokenCount, 125000);
    assert.equal(data.projects[0].conversationCount, 3);
    assert.ok(data.projects[0].displayPath.includes("跨 2 台设备合并"), "merged project displayPath should note multi-device merge");
    assert.equal(data.projects[0].fullPath, "/Users/songh/antigravity-ui-suggestion", "local fullPath preserved for quick reveal");

    // 同邮箱账号跨设备合并（含 convIds & 折算消耗与热力图数据）
    assert.equal(data.accountDistribution.length, 1);
    assert.equal(data.accountDistribution[0].account, "shared@gmail.com");
    assert.equal(data.accountDistribution[0].totalTokens, 125000);
    assert.equal(data.accountDistribution[0].conversationCount, 3);
    assert.equal(data.accountDistribution[0].convIds.length, 3);
    assert.equal(data.totalConversations, 3);
    assert.equal(data.totalTokens.total, 125000);

    // _cloudMeta 设备贡献占比
    assert.equal(data._cloudMeta.machineCount, 2);
    assert.equal(data._cloudMeta.offlineCache, false);
    const shareSum = data._cloudMeta.machines.reduce((acc, m) => acc + m.sharePct, 0);
    assert.ok(Math.abs(shareSum - 100) <= 0.2, `machine sharePct sum must be ~100, got ${shareSum}`);

    // 单机范围过滤
    const winId = winMgr.getState().machineId;
    const onlyWin = macMgr.getMergedOverview({ scope: `machine:${winId}` });
    assert.equal(onlyWin.data.timeRangeSeries[0].inputTok, 8000);

    // 离线降级：写入坏连接后同步失败，但 getMergedOverview 仍平滑回退到缓存并标记 offlineCache=true
    macMgr.saveConfig({ databaseUrl: "mysql://user:pw@127.0.0.1:1/bad" });
    const badSync = await macMgr.syncNow();
    assert.equal(badSync.ok, false);
    const offlineOv = macMgr.getMergedOverview({ scope: "merged" });
    assert.equal(offlineOv.ok, true);
    assert.equal(offlineOv.data._cloudMeta.offlineCache, true);
    assert.equal(offlineOv.data.timeRangeSeries[0].inputTok, 20000);

    // DDL 输出检查
    for (const d of ["mysql", "postgres", "sqlite"]) {
      const sql = getSchemaDdl(d);
      assert.ok(sql.includes("gh_machines") && sql.includes("gh_daily_totals") && sql.includes("gh_hourly_totals") && sql.includes("gh_daily_breakdowns"));
    }
  } finally {
    macMgr.close();
    winMgr.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Sidecar /api/suite-cloud-db routes wire cleanly and never leak raw credentials", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-cloud-route-"));
  const dataDir = path.join(tmpRoot, "data");
  const dbPath = path.join(tmpRoot, "route-test.db");
  fs.mkdirSync(dataDir, { recursive: true });

  const ext = initSuiteExtensions({
    dataDir,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    getLocalAnalyticsOverview: () => makeSampleOverview({ inTok: 4000, outTok: 1000, cacheRead: 10000 })
  });

  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});

    for (const key of [
      "GET /api/suite-cloud-db",
      "POST /api/suite-cloud-db",
      "POST /api/suite-cloud-db/test",
      "POST /api/suite-cloud-db/sync",
      "GET /api/suite-cloud-db/overview",
      "GET /api/suite-cloud-db/ddl"
    ]) {
      assert.ok(routes.has(key), `missing route ${key}`);
    }

    const postCfg = routes.get("POST /api/suite-cloud-db");
    const getCfg = routes.get("GET /api/suite-cloud-db");
    const postTest = routes.get("POST /api/suite-cloud-db/test");
    const postSync = routes.get("POST /api/suite-cloud-db/sync");
    const getOv = routes.get("GET /api/suite-cloud-db/overview");
    const getDdl = routes.get("GET /api/suite-cloud-db/ddl");

    const saved = postCfg({ machineName: "测试工作站", databaseUrl: "mysql://u:TopSecretPass99@127.0.0.1:3306/ag" });
    assert.equal(saved.ok, true);
    assert.equal(saved.configured, true);
    assert.ok(!JSON.stringify(saved).includes("TopSecretPass99"), "POST /api/suite-cloud-db must never leak raw password");
    assert.ok(!JSON.stringify(getCfg()).includes("TopSecretPass99"), "GET /api/suite-cloud-db must never leak raw password");

    // 切换为本地 SQLite 并跑通 /test + /sync + /overview + /ddl
    postCfg({ databaseUrl: dbPath });
    const tRes = await postTest({});
    assert.equal(tRes.ok, true);
    assert.equal(tRes.dialect, "sqlite");

    const sRes = await postSync({});
    assert.equal(sRes.ok, true);
    assert.equal(sRes.machineCount, 1);

    const ovRes = await getOv({ scope: "merged" }, { url: "/api/suite-cloud-db/overview?scope=merged" });
    assert.equal(ovRes.ok, true);
    assert.equal(ovRes.data.timeRangeSeries[0].inputTok, 4000);

    // 模拟另一台设备远程写入共享数据库，再通过 ?refresh=1 拉取，全部统计图底层数据应即时包含两台设备合并值
    const peerDir = path.join(tmpRoot, "peer-data");
    fs.mkdirSync(peerDir, { recursive: true });
    const peerMgr = createCloudDbSyncManager({
      dataDir: peerDir,
      appVersion: "2.2.45",
      getLocalOverview: () => makeSampleOverview({ inTok: 6000, outTok: 1500, cacheRead: 20000, convIds: ["conv-peer-1"] }),
      disableAutoTimer: true
    });
    try {
      peerMgr.saveConfig({ machineName: "家里主机", databaseUrl: dbPath });
      const ps = await peerMgr.syncNow();
      assert.equal(ps.ok, true);
    } finally {
      peerMgr.close();
    }

    const refreshedOv = await getOv({ scope: "merged", refresh: "1" }, { url: "/api/suite-cloud-db/overview?scope=merged&refresh=1" });
    assert.equal(refreshedOv.ok, true);
    assert.equal(refreshedOv.data.timeRangeSeries[0].inputTok, 10000, "refresh=1 must pull newly synced remote peer immediately");
    assert.equal(refreshedOv.data.projects[0].tokenCount, 42500, "all-time projects must immediately include remote peer");
    assert.equal(refreshedOv.data._cloudMeta.machineCount, 2);

    const ddlRes = getDdl({ dialect: "postgres" }, { url: "/api/suite-cloud-db/ddl?dialect=postgres" });
    assert.equal(ddlRes.ok, true);
    assert.ok(ddlRes.sql.includes("gh_daily_breakdowns"));
  } finally {
    ext.closeBridge();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
