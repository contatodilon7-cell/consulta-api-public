// Suite automatizada v3.0.0 da Central Empresarial, Fiscal & TI.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_PORT = 3899;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

function mod11Key(body43) {
  let sum = 0;
  let w = 2;
  for (let i = body43.length - 1; i >= 0; i--) {
    sum += Number(body43[i]) * w;
    w = w === 9 ? 2 : w + 1;
  }
  const rem = sum % 11;
  return body43 + String(rem < 2 ? 0 : 11 - rem);
}

function makeCpf(base9) {
  const digits = base9.split("").map(Number);
  const calc = (arr) => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i] * (arr.length + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  const d1 = calc(digits);
  const d2 = calc([...digits, d1]);
  return digits.join("") + d1 + d2;
}

function mod10Field(str) {
  let sum = 0;
  let w = 2;
  for (let i = str.length - 1; i >= 0; i--) {
    let p = Number(str[i]) * w;
    if (p > 9) p = Math.floor(p / 10) + (p % 10);
    sum += p;
    w = w === 2 ? 1 : 2;
  }
  const r = sum % 10;
  return r === 0 ? 0 : 10 - r;
}

function makeValidBoleto47() {
  const beforeDv = "0019";
  const afterDv = "100000000150001234567890123456789012345";
  const raw43 = beforeDv + afterDv;
  let sum = 0;
  let w = 2;
  for (let i = raw43.length - 1; i >= 0; i--) {
    sum += Number(raw43[i]) * w;
    w = w === 9 ? 2 : w + 1;
  }
  const rem = sum % 11;
  const dvG = rem === 0 || rem === 1 || rem === 10 ? 1 : 11 - rem;
  const barcode = beforeDv + String(dvG) + afterDv;
  const c1 = barcode.slice(0, 4) + barcode.slice(19, 24);
  const c2 = barcode.slice(24, 34);
  const c3 = barcode.slice(34, 44);
  return c1 + mod10Field(c1) + c2 + mod10Field(c2) + c3 + mod10Field(c3) + dvG + barcode.slice(5, 19);
}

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

    // 1. /health v3.0.0
    {
      const r = await req("/health");
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.equal(r.body.versao, "3.0.0");
      check("GET /health -> 200 (v3.0.0)");
    }

    // 2. /api/docs
    {
      const r = await req("/api/docs");
      assert.equal(r.status, 200);
      assert.equal(r.body.openapi, "3.0.3");
      assert.ok(r.body.paths["/api/fotos"]);
      assert.ok(r.body.paths["/api/score"]);
      assert.ok(r.body.paths["/api/dossie/{cnpj}"]);
      assert.ok(r.body.paths["/api/lote"]);
      assert.ok(r.body.paths["/api/validar"]);
      assert.ok(r.body.paths["/api/bcb"]);
      assert.ok(r.body.paths["/api/atualizacoes"]);
      check("GET /api/docs -> OpenAPI 3.0.3 com rotas v3.0.0");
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

    // 9. Base de Estudos (26+ temas + ranking relevancia + CRUD)
    {
      const all = await req("/api/registros");
      assert.equal(all.status, 200);
      assert.ok(all.body.resultado.total >= 26, `Esperado >= 26 temas, veio ${all.body.resultado.total}`);

      const ranked = await req("/api/registros?q=LGPD");
      assert.equal(ranked.status, 200);
      assert.ok(ranked.body.resultado.registros.length >= 1);
      assert.ok(typeof ranked.body.resultado.registros[0].relevancia_score === "number");

      const created = await req("/api/registros", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          titulo: "Registro Temporario Teste v3.0",
          categoria: "Teste",
          tags: ["tmp", "v30"],
          conteudo: "Teste CRUD v3.0.",
        }),
      });
      assert.equal(created.status, 201);
      const id = created.body.resultado.id;

      const deleted = await req(`/api/registros/${encodeURIComponent(id)}`, { method: "DELETE" });
      assert.equal(deleted.status, 200);
      assert.equal(deleted.body.resultado.removido, true);
      check("Base de estudos (26+ temas, relevancia_score e CRUD)");
    }

    // 10. Empresarial: Dossie CNPJ, BCB SGS, Lote CSV, Validadores Fiscais & Atualizacoes
    {
      const [rBcb, rDossie] = await Promise.all([
        req("/api/bcb"),
        req("/api/dossie/00000000000191"),
      ]);
      assert.equal(rBcb.status, 200);
      assert.ok(Array.isArray(rBcb.body.resultado.indicadores) && rBcb.body.resultado.indicadores.length === 4);

      assert.equal(rDossie.status, 200);
      assert.match(rDossie.body.resultado.empresa.razao_social, /BANCO DO BRASIL/i);
      assert.ok(typeof rDossie.body.resultado.score_cadastral.score === "number");
      assert.ok(Array.isArray(rDossie.body.resultado.alertas_empresariais));

      const rLote = await req("/api/lote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo: "cep", itens: ["01001-000", "20040-002"] }),
      });
      assert.equal(rLote.status, 200);
      assert.equal(rLote.body.resultado.total, 2);
      assert.equal(rLote.body.resultado.sucessos, 2);

      const cpfValid = makeCpf("123456789");
      const nfeValid = mod11Key("3526050000000000019155001000000123187654321");
      const boletoValid = makeValidBoleto47();

      const [rCpfOk, rCpfBad, rNfe, rBoleto, rPix] = await Promise.all([
        req("/api/validar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tipo: "cpf", valor: cpfValid }),
        }),
        req("/api/validar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tipo: "cpf", valor: "11111111111" }),
        }),
        req("/api/validar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tipo: "nfe", valor: nfeValid }),
        }),
        req("/api/validar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tipo: "boleto", valor: boletoValid }),
        }),
        req("/api/validar", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tipo: "pix",
            chave: "financeiro@empresa.com.br",
            nome: "EMPRESA TESTE",
            cidade: "SAO PAULO",
            valor: "149.90",
            txid: "PED123",
          }),
        }),
      ]);

      assert.equal(rCpfOk.body.resultado.valido, true);
      assert.equal(rCpfBad.body.resultado.valido, false);
      assert.equal(rNfe.body.resultado.valido, true);
      assert.equal(rNfe.body.resultado.uf, "SP");
      assert.equal(rBoleto.body.resultado.valido, true);
      assert.equal(rBoleto.body.resultado.banco_codigo, "001");
      assert.equal(rPix.status, 200);
      assert.ok(rPix.body.resultado.payload.startsWith("000201"));
      assert.equal(rPix.body.resultado.crc16.length, 4);

      const rSync = await req("/api/atualizacoes/sync", { method: "POST" });
      assert.equal(rSync.status, 200);
      assert.ok(rSync.body.resultado.ultima_sincronizacao);

      const rAtu = await req("/api/atualizacoes");
      assert.equal(rAtu.status, 200);
      assert.equal(rAtu.body.resultado.versao_atual, "3.0.0");

      check("Empresarial (BCB SGS, Dossie CNPJ, Lote CSV, CPF, NF-e 44d, Boleto 47d, PIX EMV e Sync)");
    }

    // 11. Stats e HTML com 7 abas (Empresarial + 10 blocos)
    {
      const stats = await req("/api/stats");
      assert.equal(stats.status, 200);
      assert.ok(stats.body.totalRequests > 0);
      const html = await req("/");
      assert.equal(html.status, 200);
      assert.match(html.headers.get("content-type") || "", /text\/html/);
      for (const id of [
        "tab-empresarial", "block-cep", "block-cnpj", "block-bancos", "block-dns", "block-ip",
        "block-ddd", "block-uf", "block-feriados", "block-geral", "block-ncmfipe",
      ]) {
        assert.ok(html.body.includes(id), `Bloco/aba ausente no HTML: ${id}`);
      }
      check("GET /api/stats e GET / (HTML 7 abas + tab-empresarial + 10 blocos)");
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
      process.exitCode = 1;
    }
  }
}

runTests().catch((err) => {
  console.error("FALHA NO TESTE:", err);
  process.exit(1);
});
