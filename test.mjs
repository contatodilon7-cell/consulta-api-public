// Suite automatizada v4.0.0 — SMART CONSULTAS BR
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TEST_PORT = 3899;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

function mod11Key(body43) {
  let sum = 0;
  let w = 2;
  for (let i = body43.length - 1; i >= 0; i -= 1) {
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
    for (let i = 0; i < arr.length; i += 1) s += arr[i] * (arr.length + 1 - i);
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
  for (let i = str.length - 1; i >= 0; i -= 1) {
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
  for (let i = raw43.length - 1; i >= 0; i -= 1) {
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

function makeValidCnj(seq = "0000123", ano = "2024", j = "8", tr = "26", orig = "0100") {
  const r1 = Number(seq) % 97;
  const r2 = Number(`${r1}${ano}${j}${tr}`) % 97;
  const r3 = Number(`${r2}${orig}00`) % 97;
  const dv = String(98 - r3).padStart(2, "0");
  return `${seq}-${dv}.${ano}.${j}.${tr}.${orig}`;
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

    // 1. /health e /api/docs v4.0.0
    {
      const r = await req("/health");
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      assert.equal(r.body.versao, "4.0.0");

      const docs = await req("/api/docs");
      assert.equal(docs.status, 200);
      assert.equal(docs.body.openapi, "3.0.3");
      for (const p of ["/api/puxar-tudo", "/api/empresa/nome", "/api/base", "/api/casos", "/api/conectores"]) {
        assert.ok(docs.body.paths[p], `Rota ausente no OpenAPI: ${p}`);
      }
      check("GET /health (v4.0.0) e GET /api/docs (rotas v4.0)");
    }

    // 2. Puxar Tudo 360 (CNPJ, dominio .br -> CNPJ titular, NF-e 44d, CNJ 20d)
    {
      const cnpj360 = await req("/api/puxar-tudo?q=00000000000191");
      assert.equal(cnpj360.status, 200);
      assert.equal(cnpj360.body.resultado.tipo_detectado, "cnpj");
      assert.match(cnpj360.body.resultado.ficha_principal.empresa.razao_social, /BANCO DO BRASIL/i);

      const dom360 = await req("/api/puxar-tudo?q=totvs.com.br");
      assert.equal(dom360.status, 200);
      assert.equal(dom360.body.resultado.tipo_detectado, "dominio");
      assert.equal(dom360.body.resultado.ficha_principal.rdap_br?.titular_cnpj, "53113791000122");

      const nfeKey = mod11Key("3526050000000000019155001000000123187654321");
      const nfe360 = await req(`/api/puxar-tudo?q=${nfeKey}`);
      assert.equal(nfe360.status, 200);
      assert.equal(nfe360.body.resultado.tipo_detectado, "nfe");
      assert.equal(nfe360.body.resultado.ficha_principal.valido, true);

      const cnjValid = makeValidCnj();
      const cnj360 = await req(`/api/puxar-tudo?q=${encodeURIComponent(cnjValid)}`);
      assert.equal(cnj360.status, 200);
      assert.equal(cnj360.body.resultado.tipo_detectado, "processo_cnj");
      assert.equal(cnj360.body.resultado.ficha_principal.npu.valido, true);

      check("GET /api/puxar-tudo (CNPJ, dominio .br -> CNPJ, NF-e 44d, CNJ 20d)");
    }

    // 3. Empresa por nome + Email corporativo -> RDAP CNPJ
    {
      const rNome = await req("/api/empresa/nome?q=totvs");
      assert.equal(rNome.status, 200);
      assert.equal(rNome.body.resultado.cnpj_descoberto, "53113791000122");
      assert.match(rNome.body.resultado.empresa_destaque.razao_social, /TOTVS/i);

      const rMail = await req("/api/email/contato@magazineluiza.com.br");
      assert.equal(rMail.status, 200);
      assert.equal(rMail.body.resultado.corporativo, true);
      assert.equal(rMail.body.resultado.empresa_titular.cnpj, "47960950000121");

      check("GET /api/empresa/nome?q=totvs e GET /api/email/contato@magazineluiza.com.br");
    }

    // 4. Validadores v4.0 (CPF + regiao fiscal, NFe, Boleto, PIX EMV roundtrip, CNJ valid/invalid, Placa)
    {
      const cpfSp = makeCpf("123456788");
      const nfeValid = mod11Key("3526050000000000019155001000000123187654321");
      const boletoValid = makeValidBoleto47();
      const cnjOk = makeValidCnj();
      const cnjBad = "0000123-00.2024.8.26.0100";

      const [rCpf, rNfe, rBol, rPix, rCnjOk, rCnjBad, rPlaca] = await Promise.all([
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "cpf", valor: cpfSp }) }),
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "nfe", valor: nfeValid }) }),
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "boleto", valor: boletoValid }) }),
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "pix", chave: "financeiro@empresa.com.br", nome: "EMPRESA TESTE", cidade: "SAO PAULO", valor: "149.90", txid: "PED01" }) }),
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "cnj", valor: cnjOk }) }),
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "cnj", valor: cnjBad }) }),
        req("/api/validar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tipo: "placa", valor: "ABC1D23" }) }),
      ]);

      assert.equal(rCpf.body.resultado.valido, true);
      assert.match(rCpf.body.resultado.regiao_fiscal, /8a Regiao.*SP/);
      assert.equal(rNfe.body.resultado.valido, true);
      assert.equal(rBol.body.resultado.valido, true);
      assert.equal(rPix.status, 200);
      assert.ok(rPix.body.resultado.payload.startsWith("000201"));

      const rPixDec = await req("/api/validar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo: "pix_decode", valor: rPix.body.resultado.payload }),
      });
      assert.equal(rPixDec.status, 200);
      assert.equal(rPixDec.body.resultado.valido, true);
      assert.equal(rPixDec.body.resultado.crc_valido, true);
      assert.equal(rPixDec.body.resultado.chave, "financeiro@empresa.com.br");
      assert.equal(rPixDec.body.resultado.txid, "PED01");

      assert.equal(rCnjOk.body.resultado.valido, true);
      assert.equal(rCnjOk.body.resultado.tribunal_sigla, "TJSP");
      assert.equal(rCnjBad.body.resultado.valido, false);

      assert.equal(rPlaca.body.resultado.valido, true);
      assert.equal(rPlaca.body.resultado.padrao, "Mercosul");
      assert.equal(rPlaca.body.resultado.equivalente, "ABC1323");

      check("POST /api/validar (CPF regiao, NF-e, Boleto, PIX EMV round-trip, CNJ Mod-97, Placa Mercosul)");
    }

    // 5. BCB SGS, PIX Participantes, CVM Corretoras & FIPE
    {
      const [rBcb, rPixPart, rCvm, rFipeMod] = await Promise.all([
        req("/api/bcb"),
        req("/api/pix/participantes?q=nubank"),
        req("/api/cvm/corretoras?q=XP"),
        req("/api/fipe/veiculos/carros/21"),
      ]);
      assert.equal(rBcb.status, 200);
      assert.equal(rBcb.body.resultado.indicadores.length, 4);
      assert.equal(rPixPart.status, 200);
      assert.ok(rPixPart.body.resultado.total_encontrado >= 1);
      assert.equal(rCvm.status, 200);
      assert.ok(rCvm.body.resultado.itens.length >= 1);
      assert.equal(rFipeMod.status, 200);
      assert.ok(rFipeMod.body.resultado.veiculos.length >= 1);
      check("GET /api/bcb, /api/pix/participantes, /api/cvm/corretoras e /api/fipe/veiculos");
    }

    // 6. Base Propria (import CSV -> search -> delete cleanup)
    {
      const imp = await req("/api/base/importar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          formato: "csv",
          etiqueta: "teste-v4",
          conteudo: "nome;cnpj;cidade\nEmpresa Teste Gamma;11222333000181;Campinas",
        }),
      });
      assert.equal(imp.status, 201);
      assert.equal(imp.body.resultado.importados, 1);

      const search = await req("/api/base?q=Gamma");
      assert.equal(search.status, 200);
      assert.ok(search.body.resultado.itens.some((x) => x.cnpj === "11222333000181"));
      const tempId = search.body.resultado.itens.find((x) => x.cnpj === "11222333000181").id;

      const del = await req(`/api/base/${encodeURIComponent(tempId)}`, { method: "DELETE" });
      assert.equal(del.status, 200);
      assert.equal(del.body.resultado.removido, true);
      check("Base Propria (POST /api/base/importar, GET /api/base, DELETE /api/base/:id)");
    }

    // 7. Conectores BYO-API, Casos CRUD e Historico
    {
      const rCon = await req("/api/conectores");
      assert.equal(rCon.status, 200);
      assert.equal(rCon.body.resultado.conectores.length, 4);

      const rConQ = await req("/api/conectores/datajud_cnj/consultar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ valor: makeValidCnj() }),
      });
      assert.equal(rConQ.status, 200);
      assert.equal(rConQ.body.resultado.npu.valido, true);

      const caso = await req("/api/casos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titulo: "Caso Teste v4", documento_alvo: "00000000000191" }),
      });
      assert.equal(caso.status, 201);
      const casoId = caso.body.resultado.id;

      const addIt = await req(`/api/casos/${encodeURIComponent(casoId)}/item`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ modulo: "dossie", consulta: "00000000000191", resumo: "OK" }),
      });
      assert.equal(addIt.status, 200);
      assert.equal(addIt.body.resultado.itens.length, 1);

      const delCaso = await req(`/api/casos/${encodeURIComponent(casoId)}`, { method: "DELETE" });
      assert.equal(delCaso.status, 200);

      const hist = await req("/api/historico");
      assert.equal(hist.status, 200);
      assert.ok(hist.body.resultado.itens.length >= 1);

      const clrHist = await req("/api/historico", { method: "DELETE" });
      assert.equal(clrHist.status, 200);

      check("Conectores BYO-API, Casos (CRUD) e Historico");
    }

    // 8. Bloqueios de seguranca (403 cvv/live e 400 PAN completo)
    {
      const rFull = await req("/api/bin/4111111111111111");
      assert.equal(rFull.status, 400);

      const rBlock = await req("/api/security/flow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bin: "516292", cvv: "123", live: true }),
      });
      assert.equal(rBlock.status, 403);
      check("Bloqueios de seguranca (HTTP 403 em cvv/live e 400 PAN completo)");
    }

    // 9. Frontend HTML Smart Azul (30 modulos + module-grid)
    {
      const html = await req("/");
      assert.equal(html.status, 200);
      assert.match(html.headers.get("content-type") || "", /text\/html/);
      assert.ok(html.body.includes('data-theme="smart-azul"'), "Tema smart-azul ausente");
      assert.ok(html.body.includes('id="module-grid"'), "module-grid ausente");
      const matches = html.body.match(/\{ id: "[a-z0-9-]+", title:/g) || [];
      assert.equal(matches.length, 32, `Esperado exatamente 32 modulos, encontrado ${matches.length}`);
      assert.ok(html.body.includes("CPF NÍVEL 1"), "modulo CPF nivel 1 ausente");
      assert.ok(html.body.includes("CPF NÍVEL 3"), "modulo CPF nivel 3 ausente");
      check("GET / (HTML Smart Azul, module-grid e 32 modulos com 3 niveis de CPF)");
    }

    // 10. Etapa 1 (Empresarial & Documentos): /api/cpf/:cpf, /api/qsa/:cnpj, /api/ie/:cnpj, /api/cnpj/:cnpj/ie e OpenAPI
    {
      const cpf = makeCpf("529982247");
      const rCpf = await req(`/api/cpf/${cpf}`);
      assert.equal(rCpf.status, 200);
      assert.equal(rCpf.body.resultado.valido, true);
      assert.equal(rCpf.body.resultado.regiao_numero, 7);
      assert.deepEqual(rCpf.body.resultado.ufs_regiao, ["ES", "RJ"]);
      assert.ok(rCpf.body.resultado.base_propria);
      assert.ok(rCpf.body.resultado.conectores?.kyc_comercial);
      assert.ok(rCpf.body.resultado.conectores?.cgu_sancoes);

      const rCpfBad = await req("/api/cpf/123");
      assert.equal(rCpfBad.status, 400);

      const rQsa = await req("/api/qsa/00000000000191");
      assert.equal(rQsa.status, 200);
      assert.ok(rQsa.body.resultado.resumo_societario);
      assert.ok(Array.isArray(rQsa.body.resultado.qsa));

      const rQsaInvalid = await req("/api/qsa/12345678901234");
      assert.equal(rQsaInvalid.status, 400);

      const rIe = await req("/api/ie/47960950000121");
      assert.equal(rIe.status, 200);
      assert.ok(rIe.body.resultado.resumo_ie);
      assert.ok(Array.isArray(rIe.body.resultado.inscricoes_estaduais));

      const rIeAlt = await req("/api/cnpj/47960950000121/ie");
      assert.equal(rIeAlt.status, 200);

      const rEmpUf = await req("/api/empresa/nome?q=totvs&uf=SP");
      assert.equal(rEmpUf.status, 200);
      assert.equal(rEmpUf.body.resultado.filtros.uf, "SP");
      assert.ok(rEmpUf.body.resultado.candidatos_cnpj[0].score_relevancia >= 50);

      const docs = await req("/api/docs");
      assert.equal(docs.status, 200);
      assert.ok(docs.body.paths["/api/qsa/{cnpj}"]);
      assert.ok(docs.body.paths["/api/ie/{cnpj}"]);
      assert.ok(docs.body.paths["/api/cpf/{cpf}"]);

      check("Etapa 1: /api/cpf, /api/qsa, /api/ie, /api/empresa/nome?uf=SP e OpenAPI");
    }

    // 11. Mock de API Propria de CPF via conector kyc_custom -> ficha_completa
    {
      const mockServer = http.createServer((mReq, mRes) => {
        mRes.writeHead(200, { "Content-Type": "application/json" });
        mRes.end(JSON.stringify({
          nome: "Pessoa Teste API Propria",
          data_nascimento: "1990-05-15",
          sexo: "M",
          nome_mae: "Maria Teste",
          rg: { numero: "123456789", orgao_emissor: "SSP", uf: "SP" },
          score: { valor: 785, faixa: "Bom" },
          enderecos: [{ logradouro: "Av Paulista", numero: "1000", bairro: "Bela Vista", cidade: "Sao Paulo", uf: "SP", cep: "01310-100" }],
          telefones: [{ numero: "11999998888", tipo: "Celular", whatsapp: true }],
          emails: ["teste@exemplo.com.br"],
          parentes: [{ nome: "Maria Teste", parentesco: "Mae" }],
        }));
      });
      await new Promise((r) => mockServer.listen(0, "127.0.0.1", r));
      const mockPort = mockServer.address().port;

      try {
        const cpf = makeCpf("529982247");
        const saveConn = await req("/api/conectores", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: "kyc_custom", base_url: `http://127.0.0.1:${mockPort}/cpf/{cpf}`, api_key: "token-teste", method: "GET" }),
        });
        assert.equal(saveConn.status, 200);

        const rCpfFull = await req(`/api/cpf/${cpf}`);
        assert.equal(rCpfFull.status, 200);
        const fc = rCpfFull.body.resultado.ficha_completa;
        assert.ok(fc, "ficha_completa deve estar preenchida");
        assert.equal(fc.cadastral.nome, "Pessoa Teste API Propria");
        assert.equal(fc.rg.numero, "123456789");
        assert.equal(fc.score.valor, 785);
        assert.equal(fc.enderecos[0].logradouro, "Av Paulista");
        assert.equal(fc.telefones[0].numero, "11999998888");
        assert.equal(fc.parentes[0].nome, "Maria Teste");

        const rN1 = await req(`/api/cpf/${cpf}?nivel=1`);
        assert.equal(rN1.status, 200);
        const fc1 = rN1.body.resultado.ficha_completa;
        assert.equal(fc1.nivel.codigo, 1);
        assert.equal(fc1.cadastral.nome, "Pessoa Teste API Propria");
        assert.equal(fc1.enderecos, undefined);
        assert.equal(fc1.parentes, undefined);
        assert.ok((fc1.campos_bloqueados || []).some((c) => c.campo === "enderecos"));

        await req("/api/conectores", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: "kyc_custom", base_url: "", api_key: "" }),
        });
        check("API Propria de CPF (kyc_custom -> ficha_completa com RG, endereco, tel, parentes, score)");
      } finally {
        await new Promise((r) => mockServer.close(r));
      }
    }

    console.log(`\nTodas as ${passed} verificacoes v4.0.0 passaram.`);
  } finally {
    serverProc.kill("SIGTERM");
    await new Promise((resolve) => {
      serverProc.once("exit", resolve);
      setTimeout(resolve, 1000);
    });
    for (const f of ["base-propria.json", "historico.json", "casos.json", "conectores.json", "sync-state.json"]) {
      const fp = path.join(__dirname, "data", f);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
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
