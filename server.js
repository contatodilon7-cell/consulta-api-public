// language: Node 22 ESM — CONSULTA BR v3.0.0 (Empresarial, Fiscal, BCB, Score, Fotos & Estudos TI)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeBoleto,
  decodeNfeKey,
  generatePixPayload,
  validateCpf,
} from "./lib/business.js";
import { Metrics, RateLimiter } from "./lib/cache.js";
import { buildOpenApiSpec } from "./lib/openapi.js";
import {
  cache,
  checkProvidersHealth,
  computeConfidence,
  getSyncStatus,
  queryBankByCode,
  queryBcbSeries,
  queryBin,
  queryCambio,
  queryCep,
  queryCnpj,
  queryDdd,
  queryDomain,
  queryDossie,
  queryFeriados,
  queryFipeMarcas,
  queryFipePreco,
  queryFotos,
  queryIp,
  queryNcm,
  queryScore,
  queryTaxas,
  queryUf,
  queryWiki,
  runBatchQuery,
  searchBanks,
  syncOfficialBases,
  universalSearch,
} from "./lib/providers.js";
import {
  createRecord,
  deleteRecord,
  listBins,
  listRecords,
  securityFlow,
} from "./lib/store.js";
import { isValidCnpj, luhnCheck, onlyDigits } from "./lib/validators.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT) || 3848;
const API_KEY = String(process.env.API_KEY || "").trim();

const rateLimiter = new RateLimiter(90, 60_000);
const metrics = new Metrics();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload, null, 2));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 65_536) {
        reject(new Error("body_too_large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(reqPath, res) {
  const relPath = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
  const safePath = path.normalize(relPath).replace(/^(\.\.[\\/])+/, "");
  const fullPath = path.join(PUBLIC_DIR, safePath);

  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath)) {
    return false;
  }
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) return false;

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(fullPath).pipe(res);
  return true;
}

function sendProviderResult(res, startMs, tipo, consulta, result, rateHeaders) {
  const tempoMs = Date.now() - startMs;
  const cacheHeader = result.cacheStatus || "NONE";
  metrics.record({
    tipo,
    query: consulta,
    status: result.status,
    durationMs: tempoMs,
    cache: cacheHeader,
  });

  if (!result.ok) {
    return sendJson(
      res,
      result.status || 400,
      {
        ok: false,
        tipo,
        consulta,
        tempo_ms: tempoMs,
        cache: cacheHeader,
        erro: result.erro || "Falha na consulta.",
        detalhe: result.detalhe || undefined,
        dica: result.dica || undefined,
      },
      { ...rateHeaders, "X-Cache": cacheHeader }
    );
  }

  const precisao = computeConfidence(tipo, result.dados);

  return sendJson(
    res,
    result.status || 200,
    {
      ok: true,
      tipo,
      consulta,
      tempo_ms: tempoMs,
      cache: cacheHeader,
      precisao,
      resultado: result.dados,
    },
    { ...rateHeaders, "X-Cache": cacheHeader }
  );
}

const server = http.createServer(async (req, res) => {
  const startMs = Date.now();
  const url = new URL(req.url || "/", `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname;

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
    });
    res.end();
    return;
  }

  if (req.method === "GET" && pathname === "/health") {
    return sendJson(res, 200, {
      ok: true,
      servico: "api-consulta-painel",
      versao: "3.0.0",
      node: process.version,
      uptime_s: Math.floor(process.uptime()),
      api_key_ativa: Boolean(API_KEY),
      escopo: "Central empresarial e TI: dossie CNPJ, lote CSV, NF-e/Boleto/PIX, BCB SGS, dados publicos, score, fotos abertas, metadados BIN (sem live/CVV) e 26 guias.",
    });
  }

  if (req.method === "GET" && pathname === "/api/docs") {
    const proto = req.headers["x-forwarded-proto"] || "http";
    const hostHeader = req.headers.host || `${HOST}:${PORT}`;
    return sendJson(res, 200, buildOpenApiSpec(`${proto}://${hostHeader}`));
  }

  if (pathname.startsWith("/api/")) {
    if (API_KEY) {
      const provided = String(
        req.headers["x-api-key"] || url.searchParams.get("api_key") || ""
      ).trim();
      if (provided !== API_KEY) {
        return sendJson(res, 401, {
          ok: false,
          erro: "Chave de acesso invalida ou ausente. Envie o cabecalho X-API-Key.",
        });
      }
    }

    const clientIp = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "local")
      .split(",")[0]
      .trim();
    const rate = rateLimiter.check(clientIp);
    const rateHeaders = {
      "X-RateLimit-Limit": String(rate.limit),
      "X-RateLimit-Remaining": String(rate.remaining),
    };

    if (!rate.allowed) {
      return sendJson(
        res,
        429,
        {
          ok: false,
          erro: "Limite de requisicoes por minuto atingido. Aguarde alguns segundos.",
        },
        rateHeaders
      );
    }

    try {
      if (req.method === "GET" && pathname === "/api/stats") {
        return sendJson(res, 200, { ok: true, ...metrics.snapshot(cache.stats()) }, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/fontes") {
        const result = await checkProvidersHealth();
        return sendProviderResult(res, startMs, "fontes", "fontes", result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/bcb") {
        const result = await queryBcbSeries();
        return sendProviderResult(res, startMs, "bcb", "bcb-sgs", result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/atualizacoes") {
        const result = getSyncStatus();
        return sendProviderResult(res, startMs, "atualizacoes", "status", result, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/atualizacoes/sync") {
        const result = await syncOfficialBases();
        return sendProviderResult(res, startMs, "atualizacoes", "sync", result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/dossie/")) {
        const cnpj = decodeURIComponent(pathname.slice("/api/dossie/".length));
        const result = await queryDossie(cnpj);
        return sendProviderResult(res, startMs, "dossie", cnpj, result, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/lote") {
        const body = await readJsonBody(req);
        const result = await runBatchQuery(body);
        return sendProviderResult(res, startMs, "lote", body?.tipo || "lote", result, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/validar") {
        const body = await readJsonBody(req);
        const tipo = String(body?.tipo || "").trim().toLowerCase();

        if (tipo === "cpf") {
          const r = validateCpf(body.valor);
          return sendProviderResult(res, startMs, "validacao", "cpf", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        if (tipo === "cnpj") {
          const digits = onlyDigits(body.valor);
          const valido = isValidCnpj(digits);
          const formatado =
            digits.length === 14
              ? `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`
              : digits;
          return sendProviderResult(
            res,
            startMs,
            "validacao",
            "cnpj",
            {
              ok: digits.length === 14,
              status: digits.length === 14 ? 200 : 400,
              erro: digits.length === 14 ? undefined : "CNPJ deve ter 14 digitos.",
              cacheStatus: "NONE",
              dados: { tipo: "cnpj", valido, formatado },
            },
            rateHeaders
          );
        }

        if (tipo === "nfe") {
          const r = decodeNfeKey(body.valor);
          if (r.ok && r.dados.valido) {
            const cnpjRes = await queryCnpj(r.dados.cnpj_emitente).catch(() => null);
            if (cnpjRes?.ok) {
              r.dados.emitente = {
                razao_social: cnpjRes.dados.razao_social,
                nome_fantasia: cnpjRes.dados.nome_fantasia,
                situacao: cnpjRes.dados.situacao,
                municipio: cnpjRes.dados.endereco?.municipio,
                uf: cnpjRes.dados.endereco?.uf,
              };
            }
          }
          return sendProviderResult(res, startMs, "validacao", "nfe", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        if (tipo === "boleto") {
          const r = decodeBoleto(body.valor);
          if (r.ok) {
            const bankRes = await queryBankByCode(r.dados.banco_codigo).catch(() => null);
            if (bankRes?.ok) {
              r.dados.banco_nome = bankRes.dados.nome;
              r.dados.banco_completo = bankRes.dados.nome_completo;
            }
          }
          return sendProviderResult(res, startMs, "validacao", "boleto", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        if (tipo === "pix") {
          const r = generatePixPayload(body);
          return sendProviderResult(res, startMs, "validacao", "pix", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        return sendProviderResult(
          res,
          startMs,
          "validacao",
          tipo || "desconhecido",
          { ok: false, status: 400, cacheStatus: "NONE", erro: "Informe tipo: nfe, boleto, cpf, cnpj ou pix." },
          rateHeaders
        );
      }

      if (req.method === "GET" && pathname === "/api/fotos") {
        const q = url.searchParams.get("q") || "";
        const limite = url.searchParams.get("limite") || "12";
        const result = await queryFotos(q, limite);
        return sendProviderResult(res, startMs, "fotos", q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/score") {
        const q = url.searchParams.get("q") || "";
        const result = await queryScore(q);
        return sendProviderResult(res, startMs, "score", q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/buscar") {
        const q = url.searchParams.get("q") || "";
        const tipo = url.searchParams.get("tipo") || "auto";
        const result = await universalSearch(q, tipo);
        return sendProviderResult(res, startMs, result.tipo, q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/cep/")) {
        const cep = decodeURIComponent(pathname.slice("/api/cep/".length));
        const result = await queryCep(cep);
        return sendProviderResult(res, startMs, "cep", cep, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/cnpj/")) {
        const cnpj = decodeURIComponent(pathname.slice("/api/cnpj/".length));
        const result = await queryCnpj(cnpj);
        return sendProviderResult(res, startMs, "cnpj", cnpj, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/ddd/")) {
        const ddd = decodeURIComponent(pathname.slice("/api/ddd/".length));
        const result = await queryDdd(ddd);
        return sendProviderResult(res, startMs, "ddd", ddd, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/bancos") {
        const q = url.searchParams.get("q") || "";
        const result = await searchBanks(q);
        return sendProviderResult(res, startMs, "banco", q || "lista", result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/bancos/")) {
        const codigo = decodeURIComponent(pathname.slice("/api/bancos/".length));
        const result = await queryBankByCode(codigo);
        return sendProviderResult(res, startMs, "banco", codigo, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/dns/")) {
        const dominio = decodeURIComponent(pathname.slice("/api/dns/".length));
        const result = await queryDomain(dominio);
        return sendProviderResult(res, startMs, "dominio", dominio, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/ip/")) {
        const ip = decodeURIComponent(pathname.slice("/api/ip/".length));
        const result = await queryIp(ip);
        return sendProviderResult(res, startMs, "ip", ip, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/feriados/")) {
        const ano = decodeURIComponent(pathname.slice("/api/feriados/".length));
        const result = await queryFeriados(ano);
        return sendProviderResult(res, startMs, "feriados", ano, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/taxas") {
        const result = await queryTaxas();
        return sendProviderResult(res, startMs, "taxas", "taxas", result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/cambio") {
        const result = await queryCambio();
        return sendProviderResult(res, startMs, "cambio", "cambio", result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/ncm") {
        const q = url.searchParams.get("q") || "";
        const result = await queryNcm(q);
        return sendProviderResult(res, startMs, "ncm", q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/fipe/marcas/")) {
        const tipo = decodeURIComponent(pathname.slice("/api/fipe/marcas/".length));
        const result = await queryFipeMarcas(tipo);
        return sendProviderResult(res, startMs, "fipe_marcas", tipo, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/fipe/preco/")) {
        const codigo = decodeURIComponent(pathname.slice("/api/fipe/preco/".length));
        const result = await queryFipePreco(codigo);
        return sendProviderResult(res, startMs, "fipe", codigo, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/uf/")) {
        const sigla = decodeURIComponent(pathname.slice("/api/uf/".length));
        const result = await queryUf(sigla);
        return sendProviderResult(res, startMs, "uf", sigla, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/wiki") {
        const q = url.searchParams.get("q") || "";
        const result = await queryWiki(q);
        return sendProviderResult(res, startMs, "wiki", q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/bins") {
        const q = url.searchParams.get("q") || "";
        const items = listBins({ q });
        return sendProviderResult(
          res,
          startMs,
          "bin",
          q || "catalogo",
          {
            ok: true,
            status: 200,
            cacheStatus: "LOCAL",
            dados: {
              total: items.length,
              bins: items,
              escopo: "Metadados publicos apenas. Nao realiza checagem live/fail.",
            },
          },
          rateHeaders
        );
      }

      if (req.method === "GET" && pathname.startsWith("/api/bin/")) {
        const bin = decodeURIComponent(pathname.slice("/api/bin/".length));
        const result = await queryBin(bin);
        return sendProviderResult(res, startMs, "bin", bin, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/security/luhn") {
        const pan = url.searchParams.get("pan") || "";
        const check = luhnCheck(pan);
        if (!check.ok) {
          return sendProviderResult(
            res,
            startMs,
            "luhn",
            "pan_teste",
            { ok: false, status: 400, cacheStatus: "NONE", erro: check.error },
            rateHeaders
          );
        }
        return sendProviderResult(
          res,
          startMs,
          "luhn",
          check.masked,
          { ok: true, status: 200, cacheStatus: "NONE", dados: check },
          rateHeaders
        );
      }

      if (req.method === "POST" && pathname === "/api/security/flow") {
        const body = await readJsonBody(req);
        const result = securityFlow(body);
        return sendProviderResult(
          res,
          startMs,
          "security_flow",
          body?.bin || "flow",
          { ...result, cacheStatus: "LOCAL" },
          rateHeaders
        );
      }

      if (req.method === "GET" && pathname === "/api/registros") {
        const q = url.searchParams.get("q") || "";
        const categoria = url.searchParams.get("categoria") || "";
        const registros = listRecords({ q, categoria });
        return sendProviderResult(
          res,
          startMs,
          "local",
          q || "lista",
          {
            ok: true,
            status: 200,
            cacheStatus: "LOCAL",
            dados: { total: registros.length, registros },
          },
          rateHeaders
        );
      }

      if (req.method === "POST" && pathname === "/api/registros") {
        const body = await readJsonBody(req);
        const created = createRecord(body);
        if (!created.ok) {
          return sendProviderResult(
            res,
            startMs,
            "local_create",
            body?.titulo || "novo",
            { ok: false, status: created.status, erro: created.erro, cacheStatus: "NONE" },
            rateHeaders
          );
        }
        return sendProviderResult(
          res,
          startMs,
          "local_create",
          created.registro.titulo,
          { ok: true, status: 201, dados: created.registro, cacheStatus: "LOCAL" },
          rateHeaders
        );
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/registros/")) {
        const id = decodeURIComponent(pathname.slice("/api/registros/".length));
        const removed = deleteRecord(id);
        if (!removed) {
          return sendProviderResult(
            res,
            startMs,
            "local_delete",
            id,
            { ok: false, status: 404, erro: `Registro '${id}' nao encontrado.`, cacheStatus: "NONE" },
            rateHeaders
          );
        }
        return sendProviderResult(
          res,
          startMs,
          "local_delete",
          id,
          { ok: true, status: 200, dados: { removido: true, id }, cacheStatus: "LOCAL" },
          rateHeaders
        );
      }

      return sendJson(res, 404, { ok: false, erro: `Rota nao encontrada: ${req.method} ${pathname}` }, rateHeaders);
    } catch (err) {
      const msg =
        err?.message === "body_too_large"
          ? "Corpo da requisicao excede 64 KB."
          : err?.message === "invalid_json"
            ? "JSON malformado no corpo da requisicao."
            : `Erro interno: ${err?.message || err}`;
      const status = err?.message === "body_too_large" ? 413 : err?.message === "invalid_json" ? 400 : 500;
      metrics.record({ tipo: "erro", query: pathname, status, durationMs: Date.now() - startMs, cache: "NONE" });
      return sendJson(res, status, { ok: false, erro: msg }, rateHeaders);
    }
  }

  if (req.method === "GET" && serveStatic(pathname, res)) {
    return;
  }

  return sendJson(res, 404, { ok: false, erro: "Recurso nao encontrado." });
});

server.listen(PORT, HOST, () => {
  console.log(`API CONSULTA BR v3.0.0 rodando em http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
