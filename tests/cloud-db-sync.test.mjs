import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import vm from "node:vm";

import {
  parseDatabaseUrl,
  maskDatabaseUrl,
  getSchemaDdl,
  getSchemaStatements,
  formatSqlDateTime,
  parseDbTimestampMs,
  sealAndLockCloudDb,
  getDbPrivilegeIsolationSql,
  openCloudDbClient,
  testCloudDbConnection,
  extractMachineSnapshot,
  mergeCloudDatasetToOverview,
  signMachineRow,
  signDailyRow,
  signBreakdownRow,
  signMachineSummary,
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
async function startMockMysqlServer({ authMode = "native", expectedPassword = "secret", infoSchemaRows = null } = {}) {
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
            } else if (infoSchemaRows && /information_schema\.TABLES/i.test(sql)) {
              const cols = ["table_name", "table_comment", "column_name", "data_type", "column_comment"];
              let s = seq + 1;
              writePkt(sock, Buffer.from([cols.length]), s++);
              for (const col of cols) {
                const colDef = Buffer.concat([
                  lenEncStr("def"), lenEncStr(""), lenEncStr(""), lenEncStr(""),
                  lenEncStr(col), lenEncStr(col), Buffer.from([0x0c, 33, 0, 64, 0, 0, 0, 0xfd, 0, 0, 0, 0, 0])
                ]);
                writePkt(sock, colDef, s++);
              }
              for (const r of infoSchemaRows) {
                const cells = cols.map((c) => lenEncStr(r[c] ?? ""));
                writePkt(sock, Buffer.concat(cells), s++);
              }
              writePkt(sock, Buffer.from([0xfe, 0, 0, 2, 0, 0, 0]), s++);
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
async function startMockPgServer({ authMode = "scram", expectedPassword = "pg#secret", pgInfoRows = null } = {}) {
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
            } else if (pgInfoRows && /information_schema\.columns/i.test(sql)) {
              const cols = ["table_name", "column_name", "data_type"];
              const tParts = [Buffer.alloc(2)];
              tParts[0].writeInt16BE(cols.length, 0);
              for (const col of cols) {
                tParts.push(Buffer.from(`${col}\0`, "utf8"), Buffer.alloc(18));
              }
              sock.write(pgMsg("T", Buffer.concat(tParts)));
              for (const r of pgInfoRows) {
                const dParts = [Buffer.alloc(2)];
                dParts[0].writeInt16BE(cols.length, 0);
                for (const col of cols) {
                  const vBuf = Buffer.from(String(r[col] ?? ""), "utf8");
                  const lBuf = Buffer.alloc(4);
                  lBuf.writeInt32BE(vBuf.length, 0);
                  dParts.push(lBuf, vBuf);
                }
                sock.write(pgMsg("D", Buffer.concat(dParts)));
              }
              sock.write(pgMsg("C", Buffer.from(`SELECT ${pgInfoRows.length}\0`, "utf8")));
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

    // 首次同步自动默认生成口令并封存加锁；第二台未配口令设备必须被安全拦截，填入同口令后立即正常多机同步
    const rMacInit = await macMgr.syncNow();
    assert.equal(rMacInit.ok, true, `mac init sync failed: ${rMacInit.error}`);
    assert.equal(rMacInit.autoSealed, true, "first sync must auto-seal and lock by default");
    const unauthWin = await winMgr.syncNow();
    assert.equal(unauthWin.ok, false, "second device without shared lock secret must be rejected");
    assert.match(unauthWin.error, /已由其他设备启用防篡改锁/);
    const sharedSecret = macMgr.manageIntegritySecret({ action: "export" }).secret;
    winMgr.manageIntegritySecret({ secret: sharedSecret });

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

    const postLockSecret = routes.get("POST /api/suite-cloud-db/lock-secret");
    const exportedSecret = postLockSecret({ action: "export" }).secret;
    assert.ok(exportedSecret && exportedSecret.length >= 16, "first sync must auto-generate default integrity secret");

    // 模拟另一台设备填入共享口令后远程写入共享数据库，再通过 ?refresh=1 拉取，全部统计图底层数据应即时包含两台设备合并值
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
      peerMgr.manageIntegritySecret({ secret: exportedSecret });
      const ps = await peerMgr.syncNow();
      assert.equal(ps.ok, true, `peer sync failed: ${ps.error}`);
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

test("Schema DDL emits full Chinese table & column comments and YYYY-MM-DD HH:mm:ss datetime columns across all dialects", () => {
  // 时间格式化与双格式解析往返测试
  const sampleMs = new Date(2026, 11, 29, 9, 13, 16).getTime();
  assert.equal(formatSqlDateTime(sampleMs), "2026-12-29 09:13:16");
  assert.equal(parseDbTimestampMs("2026-12-29 09:13:16"), sampleMs);
  assert.equal(parseDbTimestampMs(1798506000000), 1798506000000);
  assert.equal(parseDbTimestampMs("1798506000000"), 1798506000000);
  assert.equal(parseDbTimestampMs(""), 0);

  // MySQL DDL：4 张表均含表注释、列注释与 DATETIME
  const mysqlDdl = getSchemaDdl("mysql");
  for (const needle of [
    "COMMENT='引力中枢-多设备同步节点表'",
    "COMMENT='引力中枢-按日聚合算力与Token消耗表'",
    "COMMENT='引力中枢-按小时聚合算力与Token消耗表'",
    "COMMENT='引力中枢-按日多维度（模型/项目/账号/工具）消耗明细表'",
    "last_sync_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近同步时间（YYYY-MM-DD HH:mm:ss）'",
    "updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '记录最后更新时间（YYYY-MM-DD HH:mm:ss）'",
    "payload_json MEDIUMTEXT NOT NULL COMMENT '该维度当日聚合明细数据（JSON）'"
  ]) {
    assert.ok(mysqlDdl.includes(needle), `MySQL DDL missing: ${needle}`);
  }
  assert.ok(!mysqlDdl.includes("NOT NULL PRIMARY KEY"), "MySQL column defs must place PRIMARY KEY at table level for safe MODIFY COLUMN");

  // PostgreSQL DDL：4 张表含 TIMESTAMP 与全部 COMMENT ON TABLE / COLUMN
  const pgDdl = getSchemaDdl("postgres");
  for (const needle of [
    "last_sync_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
    "updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP",
    "COMMENT ON TABLE gh_machines IS '引力中枢-多设备同步节点表';",
    "COMMENT ON TABLE gh_daily_totals IS '引力中枢-按日聚合算力与Token消耗表';",
    "COMMENT ON TABLE gh_hourly_totals IS '引力中枢-按小时聚合算力与Token消耗表';",
    "COMMENT ON TABLE gh_daily_breakdowns IS '引力中枢-按日多维度（模型/项目/账号/工具）消耗明细表';",
    "COMMENT ON COLUMN gh_machines.last_sync_at IS '最近同步时间（YYYY-MM-DD HH:mm:ss）';",
    "COMMENT ON COLUMN gh_daily_breakdowns.dim_type IS '统计维度类型（model/project/account/tool）';"
  ]) {
    assert.ok(pgDdl.includes(needle), `PostgreSQL DDL missing: ${needle}`);
  }
  assert.ok(getSchemaStatements("postgres").length > 50, "PostgreSQL schema statements should include CREATE TABLE + all COMMENT ON statements");

  // SQLite DDL：含中文表/字段注释且使用 TEXT 存可读时间
  const sqliteDdl = getSchemaDdl("sqlite");
  for (const needle of [
    "-- 引力中枢-多设备同步节点表",
    "-- 引力中枢-按日聚合算力与Token消耗表",
    "-- 引力中枢-按小时聚合算力与Token消耗表",
    "-- 引力中枢-按日多维度（模型/项目/账号/工具）消耗明细表",
    "last_sync_at TEXT NOT NULL DEFAULT '', -- 最近同步时间（YYYY-MM-DD HH:mm:ss）",
    "updated_at TEXT NOT NULL DEFAULT '', -- 记录最后更新时间（YYYY-MM-DD HH:mm:ss）"
  ]) {
    assert.ok(sqliteDdl.includes(needle), `SQLite DDL missing: ${needle}`);
  }
});

test("Legacy SQLite, MySQL, and PostgreSQL schemas automatically migrate BIGINT timestamps to YYYY-MM-DD HH:mm:ss and backfill comments", async () => {
  // 1. 真实 SQLite 旧表（INTEGER 毫秒戳）自动升级 + 新写入格式验证
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-cloud-migrate-"));
  const dbPath = path.join(tmpRoot, "legacy.db");
  const dataDir = path.join(tmpRoot, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");
  const legacyMs = new Date(2026, 11, 28, 15, 30, 45).getTime();
  const expectedLegacyStr = formatSqlDateTime(legacyMs);

  const seedDb = new DatabaseSync(dbPath);
  seedDb.exec(`
    CREATE TABLE gh_machines (machine_id TEXT PRIMARY KEY, machine_name TEXT NOT NULL, platform TEXT NOT NULL DEFAULT '', app_version TEXT NOT NULL DEFAULT '', last_sync_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE gh_daily_totals (machine_id TEXT NOT NULL, stat_date TEXT NOT NULL, input_tok INTEGER NOT NULL DEFAULT 0, out_tok INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, think_tok INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, user_turns INTEGER NOT NULL DEFAULT 0, eff_out_tok INTEGER NOT NULL DEFAULT 0, eff_sec REAL NOT NULL DEFAULT 0, ttft_sum REAL NOT NULL DEFAULT 0, ttft_count INTEGER NOT NULL DEFAULT 0, turn_dur_sum REAL NOT NULL DEFAULT 0, valid_turn_count INTEGER NOT NULL DEFAULT 0, tps_hist_json TEXT NOT NULL DEFAULT '{}', latency_samples_json TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (machine_id, stat_date));
    CREATE TABLE gh_hourly_totals (machine_id TEXT NOT NULL, hour_key TEXT NOT NULL, input_tok INTEGER NOT NULL DEFAULT 0, out_tok INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, think_tok INTEGER NOT NULL DEFAULT 0, requests INTEGER NOT NULL DEFAULT 0, user_turns INTEGER NOT NULL DEFAULT 0, eff_out_tok INTEGER NOT NULL DEFAULT 0, eff_sec REAL NOT NULL DEFAULT 0, ttft_sum REAL NOT NULL DEFAULT 0, ttft_count INTEGER NOT NULL DEFAULT 0, turn_dur_sum REAL NOT NULL DEFAULT 0, valid_turn_count INTEGER NOT NULL DEFAULT 0, tps_hist_json TEXT NOT NULL DEFAULT '{}', models_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (machine_id, hour_key));
    CREATE TABLE gh_daily_breakdowns (machine_id TEXT NOT NULL, stat_date TEXT NOT NULL, dim_type TEXT NOT NULL, dim_key TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (machine_id, stat_date, dim_type, dim_key));
    INSERT INTO gh_machines VALUES ('legacy-peer', '旧版主机', 'win32', '2.2.46', ${legacyMs}, ${legacyMs});
    INSERT INTO gh_daily_totals VALUES ('legacy-peer', '2026-12-27', 5000, 1000, 0, 0, 2, 1, 1000, 10, 2, 1, 5, 1, '{}', '[]', ${legacyMs});
  `);
  seedDb.close();

  const mgr = createCloudDbSyncManager({
    dataDir,
    appVersion: "2.2.47",
    getLocalOverview: () => makeSampleOverview({ date: "2026-12-28", inTok: 3000, outTok: 500, cacheRead: 1000 }),
    disableAutoTimer: true
  });
  try {
    mgr.saveConfig({ machineName: "新版 Mac", databaseUrl: dbPath });
    const syncRes = await mgr.syncNow();
    assert.equal(syncRes.ok, true, `sync on legacy sqlite failed: ${syncRes.error}`);
    assert.equal(syncRes.machineCount, 2);

    const checkDb = new DatabaseSync(dbPath);
    const legacyMachine = checkDb.prepare("SELECT last_sync_at, updated_at FROM gh_machines WHERE machine_id = 'legacy-peer'").get();
    assert.equal(legacyMachine.last_sync_at, expectedLegacyStr, "legacy peer integer last_sync_at must be converted to YYYY-MM-DD HH:mm:ss");
    assert.equal(legacyMachine.updated_at, expectedLegacyStr, "legacy peer integer updated_at must be converted to YYYY-MM-DD HH:mm:ss");

    const legacyDay = checkDb.prepare("SELECT input_tok, updated_at FROM gh_daily_totals WHERE machine_id = 'legacy-peer'").get();
    assert.equal(legacyDay.input_tok, 5000, "legacy daily data must be preserved losslessly");
    assert.equal(legacyDay.updated_at, expectedLegacyStr);

    const newMachine = checkDb.prepare("SELECT last_sync_at, updated_at FROM gh_machines WHERE machine_id != 'legacy-peer'").get();
    assert.match(String(newMachine.last_sync_at), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.match(String(newMachine.updated_at), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    checkDb.close();

    const merged = mgr.getMergedOverview({ scope: "merged" });
    assert.equal(merged.ok, true);
    const peerMeta = merged.data._cloudMeta.machines.find((m) => m.machineId === "legacy-peer");
    assert.equal(peerMeta.lastSyncAt, legacyMs, "parsed lastSyncAt from YYYY-MM-DD HH:mm:ss must round-trip to original ms");
  } finally {
    mgr.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 2. Mock MySQL 旧表（BIGINT + 无注释）自动执行 3 步无损升级与补注释
  const legacyMysqlRows = [
    { table_name: "gh_machines", table_comment: "", column_name: "machine_id", data_type: "varchar", column_comment: "" },
    { table_name: "gh_machines", table_comment: "", column_name: "last_sync_at", data_type: "bigint", column_comment: "" },
    { table_name: "gh_machines", table_comment: "", column_name: "updated_at", data_type: "bigint", column_comment: "" }
  ];
  const mysqlSrv = await startMockMysqlServer({ authMode: "native", expectedPassword: "pw", infoSchemaRows: legacyMysqlRows });
  try {
    const cfg = parseDatabaseUrl(`mysql://root:pw@127.0.0.1:${mysqlSrv.port}/app_db`);
    const res = await testCloudDbConnection(cfg);
    assert.equal(res.ok, true);
    assert.equal(res.ddlOk, true, `MySQL legacy migration should succeed: ${res.ddlError}`);
    assert.ok(mysqlSrv.queries.some((q) => /ALTER TABLE gh_machines MODIFY COLUMN last_sync_at VARCHAR\(32\)/i.test(q)), "MySQL must widen BIGINT to VARCHAR before DATETIME conversion");
    assert.ok(mysqlSrv.queries.some((q) => /UPDATE gh_machines SET last_sync_at = CASE/i.test(q)), "MySQL must convert legacy ms timestamps via DATE_ADD");
    assert.ok(
      mysqlSrv.queries.some((q) => q.includes("ALTER TABLE gh_machines COMMENT='引力中枢-多设备同步节点表'") && q.includes("DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '最近同步时间（YYYY-MM-DD HH:mm:ss）'")),
      "MySQL must apply DATETIME type and full table/column Chinese comments"
    );
  } finally {
    await mysqlSrv.close();
  }

  // 3. Mock MySQL 已升级新表（DATETIME + 签名列 + 完整注释）零多余 ALTER TABLE
  const freshMysqlRows = [
    { table_name: "gh_machines", table_comment: "引力中枢-多设备同步节点表", column_name: "machine_id", data_type: "varchar", column_comment: "设备唯一标识ID（主键）" },
    { table_name: "gh_machines", table_comment: "引力中枢-多设备同步节点表", column_name: "last_sync_at", data_type: "datetime", column_comment: "最近同步时间（YYYY-MM-DD HH:mm:ss）" },
    { table_name: "gh_machines", table_comment: "引力中枢-多设备同步节点表", column_name: "updated_at", data_type: "datetime", column_comment: "记录最后更新时间（YYYY-MM-DD HH:mm:ss）" },
    { table_name: "gh_machines", table_comment: "引力中枢-多设备同步节点表", column_name: "row_sig", data_type: "varchar", column_comment: "防篡改HMAC-SHA256行签名" },
    { table_name: "gh_machines", table_comment: "引力中枢-多设备同步节点表", column_name: "summary_sig", data_type: "varchar", column_comment: "设备全量摘要防删改签名" }
  ];
  const freshMysqlSrv = await startMockMysqlServer({ authMode: "native", expectedPassword: "pw", infoSchemaRows: freshMysqlRows });
  try {
    const cfg = parseDatabaseUrl(`mysql://root:pw@127.0.0.1:${freshMysqlSrv.port}/app_db`);
    const res = await testCloudDbConnection(cfg);
    assert.equal(res.ok, true);
    assert.ok(!freshMysqlSrv.queries.some((q) => /^ALTER TABLE/i.test(q)), "Fresh commented MySQL schema must emit zero ALTER TABLE statements");
  } finally {
    await freshMysqlSrv.close();
  }

  // 4. Mock PostgreSQL 旧表（bigint）自动转为 TIMESTAMP 并补齐全部 COMMENT ON
  const legacyPgRows = [
    { table_name: "gh_machines", column_name: "last_sync_at", data_type: "bigint" },
    { table_name: "gh_machines", column_name: "updated_at", data_type: "bigint" }
  ];
  const pgSrv = await startMockPgServer({ authMode: "scram", expectedPassword: "pgpw", pgInfoRows: legacyPgRows });
  try {
    const cfg = parseDatabaseUrl(`postgresql://pguser:pgpw@127.0.0.1:${pgSrv.port}/ag_db?sslmode=disable`);
    const res = await testCloudDbConnection(cfg);
    assert.equal(res.ok, true);
    assert.equal(res.ddlOk, true, `PostgreSQL legacy migration should succeed: ${res.ddlError}`);
    assert.ok(pgSrv.queries.some((q) => q.includes("ALTER TABLE gh_machines") && q.includes("TYPE TIMESTAMP WITHOUT TIME ZONE USING")), "PostgreSQL must convert bigint to TIMESTAMP WITHOUT TIME ZONE");
    assert.ok(pgSrv.queries.some((q) => q.includes("COMMENT ON TABLE gh_machines IS '引力中枢-多设备同步节点表'")), "PostgreSQL must emit table comments");
    assert.ok(pgSrv.queries.some((q) => q.includes("COMMENT ON COLUMN gh_daily_breakdowns.payload_json IS")), "PostgreSQL must emit column comments");
  } finally {
    await pgSrv.close();
  }
});

test("Default mandatory write-lock auto-seals on first sync, blocks external SQL writes & unauthenticated peers, rejects tampered rows without unlock backdoor, and supports removeRemoteMachine", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ag-cloud-lock-"));
  const dbPath = path.join(tmpRoot, "locked.db");
  const macDir = path.join(tmpRoot, "mac");
  const winDir = path.join(tmpRoot, "win");
  fs.mkdirSync(macDir, { recursive: true });
  fs.mkdirSync(winDir, { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");

  const macMgr = createCloudDbSyncManager({
    dataDir: macDir,
    appVersion: "2.2.48",
    getLocalOverview: () => makeSampleOverview({ date: "2026-12-28", inTok: 10000, outTok: 2000, cacheRead: 30000 }),
    disableAutoTimer: true
  });
  const winMgr = createCloudDbSyncManager({
    dataDir: winDir,
    appVersion: "2.2.48",
    getLocalOverview: () => makeSampleOverview({ date: "2026-12-28", inTok: 6000, outTok: 1000, cacheRead: 20000 }),
    disableAutoTimer: true
  });

  try {
    // 1. 模拟用户在首次升级加锁前已经存在于云端的历史归档设备（未签名）
    const extDb = new DatabaseSync(dbPath);
    for (const ddl of getSchemaStatements("sqlite")) extDb.exec(ddl);
    extDb.exec(`
      INSERT INTO gh_machines (machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig)
      VALUES ('ultra-history-archive', 'Songh-MacBook-pro-M1.local', 'darwin', '2.2.46', '2026-11-09 23:58:12', '2026-11-09 23:58:12', '', '');
      INSERT INTO gh_daily_totals (machine_id, stat_date, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, latency_samples_json, updated_at, row_sig)
      VALUES ('ultra-history-archive', '2026-11-09', 50000, 5000, 400000, 1000, 10, 2, 5000, 25, 30, 10, 40, 2, '{"200":10}', '[]', '2026-11-09 23:58:12', '');
      INSERT INTO gh_daily_breakdowns (machine_id, stat_date, dim_type, dim_key, payload_json, updated_at, row_sig)
      VALUES ('ultra-history-archive', '2026-11-09', 'model', 'gemini-3.1-pro', '{"modelId":"gemini-3.1-pro","modelName":"Gemini 3.1 Pro","inTok":50000,"outTok":5000,"cacheRead":400000,"thinkTok":1000,"requests":10,"effOutTok":5000,"effSec":25,"ttftSec":30}', '2026-11-09 23:58:12', '');
    `);
    extDb.close();

    // 2. 配置后首次 syncNow() 自动默认封存现有历史归档 + 生成防伪口令 + 挂载 12 个数据库写锁触发器（无需用户手动开锁）
    macMgr.saveConfig({ machineName: "公司 Mac", databaseUrl: dbPath });
    const s0 = await macMgr.syncNow();
    assert.equal(s0.ok, true, `auto-seal sync failed: ${s0.error}`);
    assert.equal(s0.autoSealed, true, "first sync must auto-seal existing history and arm write-lock triggers");

    // 锁口令绝不从 getState 泄露明文，且 integrityLocked 强制常驻为 true
    const st = macMgr.getState();
    const exported = macMgr.manageIntegritySecret({ action: "export" });
    assert.equal(exported.ok, true);
    assert.equal(st.integrityLocked, true);
    assert.equal(st.triggersActive, true);
    assert.equal(st.hasIntegritySecret, true);
    assert.ok(st.integrityFingerprint.length === 8);
    assert.ok(!JSON.stringify(st).includes(exported.secret), "getState must never leak integritySecret");

    // 封存后的历史归档应正常展示、0 拦截
    const sealedOv = macMgr.getMergedOverview({ scope: "merged" });
    assert.equal(sealedOv.ok, true);
    assert.equal(sealedOv.data._cloudMeta.integrity.locked, true);
    assert.equal(sealedOv.data._cloudMeta.integrity.rejectedRows, 0);
    assert.equal(sealedOv.data._cloudMeta.integrity.deleteDetectedMachines.length, 0);
    assert.equal(sealedOv.data._cloudMeta.machineCount, 2);
    assert.ok(sealedOv.data.timeRangeSeries.some((r) => r.date === "2026-11-09" && r.inputTok === 50000));

    // 3. 外部数据库管理工具直连尝试 INSERT / UPDATE / DELETE 全部被触发器报错拦截
    const hackerDb = new DatabaseSync(dbPath);
    assert.throws(
      () => hackerDb.exec(`INSERT INTO gh_machines (machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig) VALUES ('fake-pc', '伪造机', 'win32', '1.0', '2026-12-29 09:00:00', '2026-12-29 09:00:00', '', '')`),
      /Antigravity Write Lock/,
      "External INSERT must be blocked by database write-lock trigger"
    );
    assert.throws(
      () => hackerDb.exec(`UPDATE gh_daily_totals SET input_tok = 999999999 WHERE machine_id = 'ultra-history-archive'`),
      /Antigravity Write Lock/,
      "External UPDATE must be blocked by database write-lock trigger"
    );
    assert.throws(
      () => hackerDb.exec(`DELETE FROM gh_daily_totals WHERE machine_id = 'ultra-history-archive'`),
      /Antigravity Write Lock/,
      "External DELETE must be blocked by database write-lock trigger"
    );

    // 4. 模拟高权限账号强行拆掉触发器后手动篡改与捏造数据 -> 引力中枢显示层验签必须 100% 拒收，且刷新写锁触发器绝不替篡改行补签！
    for (const tbl of ["gh_machines", "gh_daily_totals", "gh_hourly_totals", "gh_daily_breakdowns"]) {
      for (const code of ["bi", "bu", "bd"]) {
        hackerDb.exec(`DROP TRIGGER IF EXISTS trg_${tbl}_${code}`);
      }
    }
    hackerDb.exec(`
      UPDATE gh_daily_totals SET input_tok = 888888888 WHERE machine_id = 'ultra-history-archive' AND stat_date = '2026-11-09';
      INSERT INTO gh_machines (machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig)
      VALUES ('fake-hacker-pc', '手工捏造设备', 'linux', '1.0', '2026-12-29 09:00:00', '2026-12-29 09:00:00', 'bad-sig', '');
      INSERT INTO gh_daily_totals (machine_id, stat_date, input_tok, out_tok, cache_read, think_tok, requests, user_turns, eff_out_tok, eff_sec, ttft_sum, ttft_count, turn_dur_sum, valid_turn_count, tps_hist_json, latency_samples_json, updated_at, row_sig)
      VALUES ('fake-hacker-pc', '2026-12-28', 777777777, 1000, 0, 0, 1, 1, 1000, 10, 1, 1, 1, 1, '{}', '[]', '2026-12-29 09:00:00', 'bad-sig');
    `);
    hackerDb.close();

    // 刷新写锁触发器只重装触发器，绝不给外部伪造数据补签
    const rearmRes = await macMgr.rearmTriggers();
    assert.equal(rearmRes.ok, true);
    assert.equal(rearmRes.triggersActive, true);

    const afterTamperSync = await macMgr.syncNow();
    assert.equal(afterTamperSync.ok, true);
    const tamperedOv = macMgr.getMergedOverview({ scope: "merged" });
    assert.ok(tamperedOv.data._cloudMeta.integrity.rejectedRows >= 3, "Forged machine & tampered rows must remain rejected after rearmTriggers");
    assert.ok(!tamperedOv.data._cloudMeta.machines.some((m) => m.machineId === "fake-hacker-pc"), "Forged machine must NOT appear in merged UI");
    assert.ok(!tamperedOv.data.timeRangeSeries.some((r) => r.inputTok >= 777777777), "Tampered/forged tokens must NEVER enter chart totals");
    assert.ok(tamperedOv.data._cloudMeta.integrity.deleteDetectedMachines.includes("Songh-MacBook-pro-M1.local"), "Summary sig mismatch must flag tampered archive");

    // 5. 第二台家里电脑：未填口令被拒，填入同一把防篡改锁口令后正常同步且绝不替 fake-hacker-pc 补签
    winMgr.saveConfig({ machineName: "家里 PC", databaseUrl: dbPath });
    const blockedWin = await winMgr.syncNow();
    assert.equal(blockedWin.ok, false, "unauthenticated second device must be blocked from overwriting cloud lock");
    assert.match(blockedWin.error, /已由其他设备启用防篡改锁/);

    const applyRes = winMgr.manageIntegritySecret({ secret: exported.secret });
    assert.equal(applyRes.ok, true);
    const winSync = await winMgr.syncNow();
    assert.equal(winSync.ok, true, `winMgr with shared lock secret must sync cleanly: ${winSync.error}`);

    // 6. 通过引力中枢「移除远程设备」在写锁开启状态下合法删除 fake-hacker-pc 与 ultra-history-archive
    const rmFake = await macMgr.removeRemoteMachine({ machineId: "fake-hacker-pc" });
    assert.equal(rmFake.ok, true);
    const rmArchive = await macMgr.removeRemoteMachine({ machineId: "ultra-history-archive" });
    assert.equal(rmArchive.ok, true, `removeRemoteMachine failed: ${rmArchive.error}`);

    const macPull = await macMgr.syncNow();
    assert.equal(macPull.ok, true);
    const cleanOv = macMgr.getMergedOverview({ scope: "merged" });
    assert.equal(cleanOv.data._cloudMeta.integrity.rejectedRows, 0);
    assert.equal(cleanOv.data._cloudMeta.machineCount, 2, "only mac + win should remain cleanly verified");
    assert.ok(!cleanOv.data._cloudMeta.machines.some((m) => m.machineId === "ultra-history-archive"));

    // 删完后写锁依然牢牢生效，外部工具无法再重新插回
    const checkLockedDb = new DatabaseSync(dbPath);
    assert.throws(
      () => checkLockedDb.exec(`INSERT INTO gh_machines (machine_id, machine_name, platform, app_version, last_sync_at, updated_at, row_sig, summary_sig) VALUES ('ultra-history-archive', '偷插回去', 'darwin', '2.2.46', '2026-11-09 23:58:12', '2026-11-09 23:58:12', '', '')`),
      /Antigravity Write Lock/,
      "After removeRemoteMachine, database write-lock must still block external re-insertion"
    );
    checkLockedDb.close();
  } finally {
    macMgr.close();
    winMgr.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // 7. Mock MySQL & PostgreSQL 写锁触发器 + 账号权限隔离 SQL 验证
  const mySrv = await startMockMysqlServer({ authMode: "native", expectedPassword: "pw" });
  try {
    const cfg = parseDatabaseUrl(`mysql://root:pw@127.0.0.1:${mySrv.port}/app_db`);
    const r = await sealAndLockCloudDb(cfg, { integritySecret: "MySecretLock#2026" });
    assert.equal(r.ok, true);
    assert.equal(r.triggersActive, true);
    assert.ok(mySrv.queries.some((q) => /^SET @ag_write_token = '[a-f0-9]{32}'$/i.test(q)));
    assert.equal(mySrv.queries.filter((q) => /^CREATE TRIGGER trg_gh_/i.test(q)).length, 12, "MySQL must install 12 BEFORE triggers across 4 tables");
  } finally {
    await mySrv.close();
  }

  const pgSrv = await startMockPgServer({ authMode: "scram", expectedPassword: "pgpw" });
  try {
    const cfg = parseDatabaseUrl(`postgresql://pguser:pgpw@127.0.0.1:${pgSrv.port}/ag_db?sslmode=disable`);
    const r = await sealAndLockCloudDb(cfg, { integritySecret: "PgSecretLock#2026" });
    assert.equal(r.ok, true);
    assert.equal(r.triggersActive, true);
    assert.ok(pgSrv.queries.some((q) => q.includes("set_config('app.ag_write_token'")));
    assert.ok(pgSrv.queries.some((q) => q.includes("CREATE OR REPLACE FUNCTION gh_enforce_write_lock()")));
    assert.equal(pgSrv.queries.filter((q) => /^CREATE TRIGGER trg_gh_/i.test(q)).length, 4, "PostgreSQL must install 4 triggers across 4 tables");
  } finally {
    await pgSrv.close();
  }

  assert.ok(getDbPrivilegeIsolationSql("mysql").includes("ag_readonly") && getDbPrivilegeIsolationSql("mysql").includes("ag_sync"));
  assert.ok(getDbPrivilegeIsolationSql("postgres").includes("ag_readonly") && getDbPrivilegeIsolationSql("postgres").includes("ag_sync"));

  // 8. 验证 Sidecar 路由严格无解锁后门 + 前端常驻锁 UI 与「全部」时间按钮契约
  const routeTmp = fs.mkdtempSync(path.join(os.tmpdir(), "ag-lock-routes-"));
  const ext = initSuiteExtensions({
    dataDir: routeTmp,
    pluginRoot: path.resolve("plugins/gravity-hub"),
    getLocalAnalyticsOverview: () => makeSampleOverview()
  });
  try {
    const routes = new Map();
    ext.registerOnOe({ api(p, h, m = "POST") { routes.set(`${m.toUpperCase()} ${p}`, h); } }, class {});
    for (const k of [
      "POST /api/suite-cloud-db/rearm-triggers",
      "POST /api/suite-cloud-db/lock-secret",
      "POST /api/suite-cloud-db/remove-machine",
      "GET /api/suite-cloud-db/lock-sql"
    ]) {
      assert.ok(routes.has(k), `missing route ${k}`);
    }
    assert.ok(!routes.has("POST /api/suite-cloud-db/unlock"), "unlock backdoor route must NOT exist");
    assert.ok(!routes.has("POST /api/suite-cloud-db/lock"), "manual re-seal backdoor route must NOT exist");
    const html = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/index.html"), "utf8");
    assert.ok(html.includes('data-range="all"'), "index.html must expose All-Time range button");
    assert.ok(html.includes("nb-btn-cdb-rearm") && html.includes("nb-btn-cdb-copy-lock-sql"), "index.html must expose mandatory write-lock controls");
    assert.ok(!html.includes("nb-btn-cdb-unlock"), "index.html must NOT expose an unlock button");
  } finally {
    ext.closeBridge();
    fs.rmSync(routeTmp, { recursive: true, force: true });
  }
});

test("All-time merged overview ignores anomalous 2001/1970 epoch rows without breaking integrity or truncating recent dates", async () => {
  const secret = "test-epoch-guard-secret-2026";
  // 1. extractMachineSnapshot must strip anomalous pre-2020 epoch rows before upload
  const dirtyLocal = makeSampleOverview({ date: "2026-12-30", inTok: 12000, outTok: 3000, cacheRead: 40000, requests: 9 });
  dirtyLocal.timeRangeSeries.unshift({ date: "2001-01-01", inputTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 1 });
  dirtyLocal.timeRangeSeries.unshift({ date: "1970-01-01", inputTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 1 });
  dirtyLocal.dailyProjectStats["2001-01-01"] = {
    "dirty-proj": { projectKey: "dirty-proj", name: "dirty-proj", inTok: 0, outTok: 0, cacheRead: 0, requests: 1, conversationIds: ["c-dirty"] }
  };
  const snap = extractMachineSnapshot(dirtyLocal, { machineId: "m-local", machineName: "LocalMac", platform: "darwin" });
  assert.equal(snap.dailyTotals.some((r) => r.statDate < "2020-01-01"), false, "extractMachineSnapshot must strip pre-2020 epoch daily rows");
  assert.equal(snap.breakdowns.some((r) => r.statDate < "2020-01-01"), false, "extractMachineSnapshot must strip pre-2020 epoch breakdown rows");
  assert.equal(snap.dailyTotals.length, 1);
  assert.equal(snap.dailyTotals[0].statDate, "2026-12-30");

  // 2. Existing signed cloud dataset containing a 2001-01-01 row must pass integrity AND exclude 2001-01-01 from merged overview
  const remoteMachine = { machineId: "m-mbp", machineName: "Songhs-MacBook-Pro.local", platform: "darwin", appVersion: "2.2.53", lastSyncAt: 1798626471000 };
  const epochRow = { machineId: "m-mbp", statDate: "2001-01-01", inputTok: 0, outTok: 0, cacheRead: 0, thinkTok: 0, requests: 1, userTurns: 0, effOutTok: 0, effSec: 0, ttftSum: 0, ttftCount: 0, turnDurSum: 0, validTurnCount: 0, tpsHist: {}, latencySamples: [] };
  const realRow = { machineId: "m-mbp", statDate: "2026-12-30", inputTok: 500000, outTok: 100000, cacheRead: 2000000, thinkTok: 10000, requests: 42, userTurns: 12, effOutTok: 100000, effSec: 1000, ttftSum: 42, ttftCount: 42, turnDurSum: 120, validTurnCount: 12, tpsHist: { "100": 42 }, latencySamples: [] };
  const epochBd = { machineId: "m-mbp", statDate: "2001-01-01", dimType: "project", dimKey: "ai-dev-standards", payload: { projectKey: "ai-dev-standards", name: "ai-dev-standards", inTok: 0, outTok: 0, cacheRead: 0, requests: 1, conversationIds: ["c0"] } };
  const realBd = { machineId: "m-mbp", statDate: "2026-12-30", dimType: "project", dimKey: "ai-dev-standards", payload: { projectKey: "ai-dev-standards", name: "ai-dev-standards", inTok: 500000, outTok: 100000, cacheRead: 2000000, requests: 42, conversationIds: ["c1"] } };
  epochRow.rowSig = signDailyRow(secret, "m-mbp", epochRow);
  realRow.rowSig = signDailyRow(secret, "m-mbp", realRow);
  epochBd.rowSig = signBreakdownRow(secret, "m-mbp", epochBd);
  realBd.rowSig = signBreakdownRow(secret, "m-mbp", realBd);
  remoteMachine.rowSig = signMachineRow(secret, remoteMachine);
  remoteMachine.summarySig = signMachineSummary(secret, "m-mbp", [epochRow, realRow], [epochBd, realBd]);

  const merged = mergeCloudDatasetToOverview(
    {
      syncedAt: 1798626471000,
      dialect: "mysql",
      machines: [remoteMachine],
      dailyRows: [epochRow, realRow],
      hourlyRows: [],
      breakdownRows: [epochBd, realBd]
    },
    {
      scope: "merged",
      localOverview: makeSampleOverview({ date: "2026-12-30", inTok: 10000, outTok: 2000, cacheRead: 50000, requests: 5 }),
      localMachineId: "m-local",
      localMachineName: "LocalMac",
      integrityLocked: true,
      integritySecret: secret
    }
  );
  assert.equal(merged._cloudMeta.integrity.rejectedRows, 0, "signed legacy 2001-01-01 row must not fail integrity verification");
  assert.equal(merged._cloudMeta.integrity.deleteDetectedMachines.length, 0, "summarySig must remain valid without false delete alert");
  assert.equal(merged.timeRangeSeries.some((d) => d.date === "2001-01-01"), false, "merged timeRangeSeries must exclude 2001-01-01");
  assert.equal(merged.totalTokens.total, 2600000 + 62000);
  assert.equal(merged.totalRequests, 47);

  // 3. Frontend resolveAllHistoryDateBounds must never truncate 2025-2026 data when 2001-01-01 or >2000-day span exists
  const appSrc = fs.readFileSync(path.resolve("plugins/gravity-hub/sidecars/dashboard/app.js"), "utf8");
  const startIdx = appSrc.indexOf("function formatDateKeyLocal(");
  const endIdx = appSrc.indexOf("function resolveRangeSpec(");
  assert.ok(startIdx > 0 && endIdx > startIdx, "failed to locate date bound helpers in app.js");
  const helperCode = appSrc.slice(startIdx, endIdx);

  const runBounds = (overview, todayStr) => {
    const sandbox = { cachedOverview: overview, result: null };
    vm.runInNewContext(
      `${helperCode}\nresult = resolveAllHistoryDateBounds(parseDateKeyLocal(${JSON.stringify(todayStr)}));`,
      sandbox
    );
    return sandbox.result;
  };

  const boundsWith2001 = runBounds(
    {
      timeRangeSeries: [
        { date: "2001-01-01", inputTok: 0, outTok: 0, cacheRead: 0, requests: 1 },
        { date: "2025-11-18", inputTok: 100, outTok: 50, cacheRead: 200, requests: 10 },
        { date: "2026-12-30", inputTok: 500, outTok: 100, cacheRead: 1000, requests: 20 }
      ],
      dailyProjectStats: { "2001-01-01": { p: { requests: 1 } } }
    },
    "2026-12-30"
  );
  assert.equal(boundsWith2001[0], "2025-11-18", "must ignore 2001-01-01 when computing all-time start");
  assert.equal(boundsWith2001[boundsWith2001.length - 1], "2026-12-30", "must include latest 2026-12-30 date");
  assert.equal(boundsWith2001.includes("2001-01-01"), false);

  const boundsOver2000Days = runBounds(
    {
      timeRangeSeries: [
        { date: "2020-01-02", inputTok: 10, outTok: 5, cacheRead: 0, requests: 1 },
        { date: "2026-12-30", inputTok: 500, outTok: 100, cacheRead: 1000, requests: 20 }
      ]
    },
    "2026-12-30"
  );
  assert.equal(boundsOver2000Days.includes("2020-01-02"), true, "must retain earliest valid date on >2000 day spans");
  assert.equal(boundsOver2000Days.includes("2026-12-30"), true, "must never truncate recent dates on >2000 day spans");

  // 4. Machine upsert during sync step 2 must NOT overwrite existing summary_sig with empty string
  const mySrv = await startMockMysqlServer({ authMode: "native", expectedPassword: "pw" });
  try {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ag-summary-preserve-"));
    try {
      const mgr = createCloudDbSyncManager({
        dataDir: tmpDir,
        appVersion: "2.2.53",
        getLocalOverview: () => makeSampleOverview({ date: "2026-12-30" }),
        disableAutoTimer: true
      });
      mgr.saveConfig({ machineName: "TestMac", databaseUrl: `mysql://root:pw@127.0.0.1:${mySrv.port}/app_db` });
      mgr.manageIntegritySecret({ secret: "SyncPreserveSecret#2026" });
      await mgr.syncNow();
      mgr.close();
      const machineUpsert = mySrv.queries.find((q) => /^INSERT INTO gh_machines /i.test(q));
      assert.ok(machineUpsert, "expected INSERT INTO gh_machines query");
      assert.equal(/ON DUPLICATE KEY UPDATE[\s\S]*summary_sig=VALUES\(summary_sig\)/i.test(machineUpsert), false, "step-2 machine upsert with empty summarySig must NOT clobber existing summary_sig");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    await mySrv.close();
  }
});
