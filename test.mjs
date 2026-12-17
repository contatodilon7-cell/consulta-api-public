// Suite automatizada v2.0 da API de Consulta Geral + BIN.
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

    // 1. /health v2
    {
      const r = await req("/health");
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.equal(r.body.versao, "2.0.0");
      check("GET /health -> 200 (v2.0.0)");
    }

    // 2. /api/docs
    {
      const r = await req("/api/docs");
      assert.equal(r.status, 200);
      assert.equal(r.body.openapi, "3.0.3");
      assert.ok(r.body.paths["/api/cambio"]);
      check("GET /api/docs -> OpenAPI 3.0.3");
    }

    // 3. CEP + Cache HIT
    {
      const r1 = await req("/api/buscar?q=01001-000");
      assert.equal(r1.status, 200);
      assert.equal(r1.body.tipo, "cep");
      assert.match(r1.body.resultado.cidade, /S[aã]o Paulo/i);

      const r2 = await req("/api/buscar?q=01001-000");
      assert.equal(r2.status, 200);
      assert.equal(r2.headers.get("x-cache"), "HIT");
      check("CEP 01001-000 + repeticao com X-Cache: HIT");
    }

    // 4. CNPJ completo + fallback + bloqueio CNPJ invalido
    {
      const rOk = await req("/api/buscar?q=00.000.000/0001-91");
      assert.equal(rOk.body.tipo, "cnpj");
      assert.ok(rOk.status === 200 || rOk.status === 429, `Status CNPJ inesperado: ${rOk.status}`);
      if (rOk.status === 200) {
        assert.match(rOk.body.resultado.razao_social, /BANCO DO BRASIL/i);
        assert.ok(Array.isArray(rOk.body.resultado.qsa));
        assert.ok(rOk.body.resultado.endereco?.municipio);
      }

      const rBad = await req("/api/cnpj/11111111111111");
      assert.equal(rBad.status, 400);
      assert.equal(rBad.body.ok, false);
      check("CNPJ completo (QSA + endereco) + rejeicao de CNPJ invalido 400");
    }

    // 5. BIN local + BIN externo (HandyAPI) + rejeicao cartao completo
    {
      const rLocal = await req("/api/buscar?q=516292");
      assert.equal(rLocal.status, 200);
      assert.equal(rLocal.body.tipo, "bin");
      assert.equal(rLocal.body.resultado.banco, "Nubank");

      const rExt = await req("/api/bin/431144");
      assert.equal(rExt.status, 200);
      assert.ok(rExt.body.resultado.bandeira);

      const rFull = await req("/api/bin/4111111111111111");
      assert.equal(rFull.status, 400);
      check("BIN local (516292) + fallback global (431144) + rejeicao cartao completo");
    }

    // 6. Security flow valido + bloqueio 403
    {
      const r = await req("/api/security/flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bin: "516292",
          claimed_bank: "Nubank",
          claimed_scheme: "Mastercard",
          test_pan: "4111111111111111",
        }),
      });
      assert.equal(r.status, 200);
      assert.equal(r.body.resultado.consistencia.tudo_bate, true);
      assert.equal(r.body.resultado.luhn_teste.valid, true);

      const rCvv = await req("/api/security/flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bin: "516292", cvv: "123" }),
      });
      assert.equal(rCvv.status, 403);

      const rLive = await req("/api/security/flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bin: "516292", live: true }),
      });
      assert.equal(rLive.status, 403);
      check("POST /api/security/flow consistente + bloqueio 403 (cvv/live)");
    }

    // 7. Banco 237
    {
      const r = await req("/api/buscar?q=237");
      assert.equal(r.status, 200);
      assert.equal(r.body.tipo, "banco");
      assert.match(r.body.resultado.nome, /BRADESCO/i);
      check("Banco 237 -> Bradesco");
    }

    // 8. Dominio DNS + TLS
    {
      const r = await req("/api/buscar?q=bb.com.br");
      assert.equal(r.status, 200);
      assert.equal(r.body.tipo, "dominio");
      assert.ok(Array.isArray(r.body.resultado.registros.ns));
      assert.ok(r.body.resultado.tls === null || typeof r.body.resultado.tls.emissor === "string");
      check("Dominio bb.com.br -> DNS + Registro.br + TLS");
    }

    // 9. IP publico e privado
    {
      const rPub = await req("/api/buscar?q=8.8.8.8");
      assert.equal(rPub.status, 200);
      assert.equal(rPub.body.resultado.escopo, "publico");

      const rPriv = await req("/api/buscar?q=192.168.1.1");
      assert.equal(rPriv.status, 200);
      assert.equal(rPriv.body.resultado.escopo, "privado_ou_reservado");
      check("IP 8.8.8.8 (publico) + 192.168.1.1 (privado_ou_reservado)");
    }

    // 10. Cambio + Taxas
    {
      const rC = await req("/api/buscar?q=cambio");
      assert.equal(rC.status, 200);
      assert.equal(rC.body.tipo, "cambio");
      assert.ok(rC.body.resultado.moedas.length >= 3);

      const rT = await req("/api/buscar?q=selic");
      assert.equal(rT.status, 200);
      assert.equal(rT.body.tipo, "taxas");
      check("Cambio em tempo real + Taxas SELIC/CDI/IPCA");
    }

    // 11. NCM + FIPE
    {
      const rN = await req("/api/ncm?q=computador");
      assert.equal(rN.status, 200);
      assert.ok(rN.body.resultado.itens.length >= 1);

      const rF = await req("/api/fipe/marcas/carros");
      assert.equal(rF.status, 200);
      assert.ok(rF.body.resultado.marcas.length >= 10);
      check("NCM (computador) + FIPE marcas (carros)");
    }

    // 12. DDD, UF, Feriados
    {
      const [rD, rU, rFer] = await Promise.all([
        req("/api/buscar?q=11"),
        req("/api/buscar?q=SP"),
        req("/api/buscar?q=2026"),
      ]);
      assert.equal(rD.status, 200);
      assert.equal(rD.body.resultado.uf, "SP");
      assert.equal(rU.status, 200);
      assert.equal(rU.body.resultado.sigla, "SP");
      assert.equal(rFer.status, 200);
      assert.ok(rFer.body.resultado.total >= 5);
      check("DDD 11 + UF SP + Feriados 2026");
    }

    // 13. Fontes externas health
    {
      const r = await req("/api/fontes");
      assert.equal(r.status, 200);
      assert.ok(r.body.resultado.fontes.length >= 5);
      check("GET /api/fontes -> saude das fontes externas");
    }

    // 14. Busca geral LGPD
    {
      const r = await req("/api/buscar?q=LGPD");
      assert.equal(r.status, 200);
      assert.equal(r.body.tipo, "geral");
      assert.ok(r.body.resultado.local.length >= 1);
      assert.ok(r.body.resultado.wikipedia.total_resultados >= 1);
      check("Busca geral LGPD -> Base Local + Wikipedia PT");
    }

    // 15. CRUD local
    {
      const created = await req("/api/registros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titulo: "Registro Temporario Teste v2",
          categoria: "Teste",
          tags: ["tmp", "v2"],
          conteudo: "Teste CRUD v2.",
        }),
      });
      assert.equal(created.status, 201);
      const createdId = created.body.resultado.id;

      const found = await req("/api/registros?q=Registro%20Temporario%20Teste%20v2");
      assert.equal(found.status, 200);
      assert.ok(found.body.resultado.registros.some((x) => x.id === createdId));

      const deleted = await req(`/api/registros/${encodeURIComponent(createdId)}`, {
        method: "DELETE",
      });
      assert.equal(deleted.status, 200);
      assert.equal(deleted.body.resultado.removido, true);
      check("CRUD /api/registros (POST -> GET -> DELETE)");
    }

    // 16. /api/stats e /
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
