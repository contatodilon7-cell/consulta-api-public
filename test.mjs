// Suite automatizada v2.1 da API de Consulta Geral + Score + Fotos + BIN.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_PORT = 3899;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

async function waitForHealth(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) return;
    } catch {
      // aguardando subida
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Servidor de teste nao respondeu em /health no tempo limite.");
}

async function req(route, options = {}) {
  const res = await fetch(`${BASE_URL}${route}`, options);
  const contentType = res.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await res.json()
    : await res.text();
  return { status: res.status, headers: res.headers, body };
}

async function runTests() {
  const serverProc = spawn(process.execPath, ["server.js"], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(TEST_PORT), HOST: "127.0.0.1" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stderrLog = "";
  serverProc.stderr.on("data", (d) => {
    stderrLog += d.toString();
  });

  try {
    await waitForHealth();
    let passed = 0;
    const check = (name) => {
      passed += 1;
      console.log(`OK [${passed}] ${name}`);
    };

    // 1. /health v2.1
    {
      const r = await req("/health");
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.equal(r.body.versao, "2.1.0");
      check("GET /health -> 200 (v2.1.0)");
    }

    // 2. /api/docs
    {
      const r = await req("/api/docs");
      assert.equal(r.status, 200);
      assert.equal(r.body.openapi, "3.0.3");
      assert.ok(r.body.paths["/api/fotos"]);
      assert.ok(r.body.paths["/api/score"]);
      check("GET /api/docs -> OpenAPI 3.0.3 (inclui /api/fotos e /api/score)");
    }

    // 3. CEP + Cache HIT + precisao
    {
      const r1 = await req("/api/buscar?q=01001-000");
      assert.equal(r1.status, 200);
      assert.equal(r1.body.tipo, "cep");
      assert.ok(r1.body.precisao?.score >= 80);
      assert.match(r1.body.resultado.cidade, /S[aã]o Paulo/i);

      const r2 = await req("/api/buscar?q=01001-000");
      assert.equal(r2.status, 200);
      assert.equal(r2.headers.get("x-cache"), "HIT");
      check("CEP 01001-000 + precisao + repeticao com X-Cache: HIT");
    }

    // 4. CNPJ completo + bloqueio invalido
    {
      const rOk = await req("/api/buscar?q=00.000.000/0001-91");
      assert.equal(rOk.body.tipo, "cnpj");
      assert.ok(rOk.status === 200 || rOk.status === 429, `Status CNPJ inesperado: ${rOk.status}`);
      if (rOk.status === 200) {
        assert.match(rOk.body.resultado.razao_social, /BANCO DO BRASIL/i);
        assert.ok(Array.isArray(rOk.body.resultado.qsa));
      }

      const rBad = await req("/api/cnpj/11111111111111");
      assert.equal(rBad.status, 400);
      check("CNPJ completo + rejeicao CNPJ invalido 400");
    }

    // 5. Fotos publicas
    {
      const r = await req("/api/fotos?q=Brasil&limite=6");
      assert.equal(r.status, 200);
      assert.ok(Array.isArray(r.body.resultado.fotos));
      assert.ok(r.body.resultado.fotos.length >= 1);
      assert.ok(r.body.resultado.fotos[0].thumb);
      assert.ok(r.body.resultado.fotos[0].url);
      check("GET /api/fotos?q=Brasil&limite=6 -> fotos abertas com thumb e url");
    }

    // 6. Score tecnico/cadastral (dominio + CNPJ)
    {
      const rDom = await req("/api/score?q=bb.com.br");
      assert.equal(rDom.status, 200);
      assert.ok(rDom.body.resultado.score >= 0 && rDom.body.resultado.score <= 100);
      assert.ok(rDom.body.resultado.criterios.length >= 4);

      const rCnpj = await req("/api/score?q=00.000.000/0001-91");
      assert.ok(rCnpj.status === 200 || rCnpj.status === 429);
      if (rCnpj.status === 200) {
        assert.ok(rCnpj.body.resultado.score >= 0 && rCnpj.body.resultado.score <= 100);
      }
      check("GET /api/score (bb.com.br + CNPJ)");
    }

    // 7. BIN local + fallback global + bloqueio PAN completo + flow 403
    {
      const rLocal = await req("/api/buscar?q=516292");
      assert.equal(rLocal.status, 200);
      assert.equal(rLocal.body.resultado.banco, "Nubank");

      const rExt = await req("/api/bin/431144");
      assert.equal(rExt.status, 200);
      assert.ok(rExt.body.resultado.bandeira);

      const rFull = await req("/api/bin/4111111111111111");
      assert.equal(rFull.status, 400);

      const rFlow = await req("/api/security/flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bin: "516292",
          claimed_bank: "Nubank",
          claimed_scheme: "Mastercard",
          test_pan: "4111111111111111",
        }),
      });
      assert.equal(rFlow.status, 200);
      assert.equal(rFlow.body.resultado.consistencia.tudo_bate, true);

      const rBlock = await req("/api/security/flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bin: "516292", cvv: "123", live: true }),
      });
      assert.equal(rBlock.status, 403);
      check("BIN local/global + fluxo Luhn + bloqueio HTTP 403 (cvv/live)");
    }

    // 8. Banco, DNS, IP, Cambio, Taxas, NCM, FIPE, DDD, UF, Feriados, Fontes
    {
      const [rBanco, rDns, rIpPub, rIpPriv, rCambio, rTaxas, rNcm, rFipe, rDdd, rUf, rFer, rFontes] =
        await Promise.all([
          req("/api/buscar?q=237"),
          req("/api/buscar?q=bb.com.br"),
          req("/api/buscar?q=8.8.8.8"),
          req("/api/buscar?q=192.168.1.1"),
          req("/api/cambio"),
          req("/api/taxas"),
          req("/api/ncm?q=computador"),
          req("/api/fipe/marcas/carros"),
          req("/api/buscar?q=11"),
          req("/api/buscar?q=SP"),
          req("/api/buscar?q=2026"),
          req("/api/fontes"),
        ]);
      assert.equal(rBanco.status, 200);
      assert.equal(rDns.status, 200);
      assert.equal(rIpPub.status, 200);
      assert.equal(rIpPriv.body.resultado.escopo, "privado_ou_reservado");
      assert.equal(rCambio.status, 200);
      assert.equal(rTaxas.status, 200);
      assert.equal(rNcm.status, 200);
      assert.equal(rFipe.status, 200);
      assert.equal(rDdd.status, 200);
      assert.equal(rUf.status, 200);
      assert.equal(rFer.status, 200);
      assert.equal(rFontes.status, 200);
      check("Banco, DNS/TLS, IP, Cambio, Taxas, NCM, FIPE, DDD, UF, Feriados e Fontes");
    }

    // 9. Base de Estudos (20+ temas + ranking relevancia + CRUD)
    {
      const all = await req("/api/registros");
      assert.equal(all.status, 200);
      assert.ok(all.body.resultado.total >= 20, `Esperado >= 20 temas, veio ${all.body.resultado.total}`);

      const ranked = await req("/api/registros?q=LGPD");
      assert.equal(ranked.status, 200);
      assert.ok(ranked.body.resultado.registros.length >= 1);
      assert.ok(typeof ranked.body.resultado.registros[0].relevancia_score === "number");

      const created = await req("/api/registros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titulo: "Registro Temporario Teste v2.1",
          categoria: "Teste",
          tags: ["tmp", "v21"],
          conteudo: "Teste CRUD v2.1.",
        }),
      });
      assert.equal(created.status, 201);
      const id = created.body.resultado.id;

      const deleted = await req(`/api/registros/${encodeURIComponent(id)}`, { method: "DELETE" });
      assert.equal(deleted.status, 200);
      assert.equal(deleted.body.resultado.removido, true);
      check("Base de estudos (20+ temas, relevancia_score e CRUD)");
    }

    // 10. Stats e HTML
    {
      const stats = await req("/api/stats");
      assert.equal(stats.status, 200);
      assert.ok(stats.body.totalRequests > 0);
      const html = await req("/");
      assert.equal(html.status, 200);
      assert.match(html.headers.get("content-type") || "", /text\/html/);
      check("GET /api/stats e GET / (HTML)");
    }

    console.log(`\nTodas as ${passed} verificacoes passaram.`);
  } finally {
    serverProc.kill("SIGTERM");
    await new Promise((resolve) => {
      serverProc.once("exit", resolve);
      setTimeout(resolve, 1000);
    });
    if (stderrLog.trim()) {
      console.error("STDERR do servidor:", stderrLog);
    }
  }
}

runTests().catch((err) => {
  console.error("FALHA NO TESTE:", err);
  process.exit(1);
});
