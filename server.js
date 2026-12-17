// language: Node 22 ESM — SMART CONSULTAS BR v4.0.0 (Painel Empresarial 360°, Receita/RDAP, BCB, Fiscal, Base Propria & Conectores)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  decodeBoleto,
  decodeCnjProcess,
  decodeNfeKey,
  decodePixPayload,
  generatePixPayload,
  validateCpf,
  validatePlate,
} from "./lib/business.js";
import { Metrics, RateLimiter } from "./lib/cache.js";
import {
  addCaseItem,
  clearHistory,
  clearImportedBase,
  createCase,
  deleteCase,
  deleteCustomRecord,
  importCustomBase,
  listCases,
  listConnectors,
  listHistory,
  logHistory,
  applyFichaNivel,
  normalizeKycProfile,
  proxyKycRequest,
  queryConnector,
  resolveKycApiOrigin,
  saveConnector,
  searchCustomBase,
} from "./lib/databank.js";
import { parseNivel } from "./lib/cpf-niveis.js";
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
  queryCvmCorretoras,
  queryDdd,
  queryDomain,
  queryDossie,
  queryEmailCorporate,
  queryEverything360,
  queryFeriados,
  queryFipeMarcas,
  queryFipePreco,
  queryFipeVeiculos,
  queryFotos,
  queryInscricaoEstadualDetalhada,
  queryIp,
  queryNcm,
  queryPixParticipants,
  queryQsa,
  queryRdapBrEntity,
  queryScore,
  queryTaxas,
  queryUf,
  queryWiki,
  runBatchQuery,
  searchBanks,
  searchCompanyByName,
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

function readJsonBody(req, maxBytes = 2_097_152) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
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

const SKIP_HISTORY_TYPES = new Set([
  "stats", "historico", "conectores_admin", "atualizacoes", "fontes", "casos", "base_admin",
]);

function summarizeForHistory(tipo, dados, result) {
  if (!result.ok) return result.erro || "Falha";
  if (!dados || typeof dados !== "object") return "OK";
  if (tipo === "cnpj") return `${dados.razao_social || ""} (${dados.situacao || ""})`;
  if (tipo === "dossie") return `${dados.empresa?.razao_social || ""} · Score ${dados.score_cadastral?.score ?? "-"}`;
  if (tipo === "puxar_tudo") return `[${dados.tipo_detectado}] ${(dados.fontes_acionadas || []).slice(0, 3).join(", ")}`;
  if (tipo === "empresa_nome") return dados.empresa_destaque ? `${dados.empresa_destaque.razao_social} (${dados.cnpj_descoberto})` : `${dados.candidatos_cnpj?.length || 0} candidato(s)`;
  if (tipo === "email") return dados.empresa_titular ? `${dados.empresa_titular.razao_social} (${dados.dominio})` : `${dados.dominio} · MX ${dados.seguranca_email?.tem_mx ? "OK" : "-"}`;
  if (tipo === "cep") return `${dados.logradouro || ""}, ${dados.cidade || ""}/${dados.uf || ""}`;
  if (tipo === "dominio") return `${dados.dominio} · ${dados.rdap_br?.titular_cnpj || `TLS ${dados.tls ? "OK" : "-"}`}`;
  if (tipo === "ip") return `${dados.ip} · ${dados.pais || dados.escopo || ""} (${dados.provedor || ""})`;
  if (tipo === "score") return `Score ${dados.score}/100 (${dados.classificacao})`;
  if (tipo === "lote") return `Lote ${dados.tipo}: ${dados.sucessos}/${dados.total} OK`;
  if (tipo === "conector") return `${dados.conector} (${dados.conector_ativo ? "API ativa" : "offline"})`;
  if (tipo === "validacao") return `${dados.tipo}: ${dados.valido === false ? "invalido" : "ok"}`;
  return "Consulta concluida";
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

  if (!SKIP_HISTORY_TYPES.has(tipo) && consulta) {
    try {
      logHistory({
        modulo: tipo,
        consulta: String(consulta),
        resumo: summarizeForHistory(tipo, result.dados, result),
        status: result.status || (result.ok ? 200 : 400),
        tempo_ms: tempoMs,
      });
    } catch {
      // ignore history disk errors
    }
  }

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
      servico: "smart-consultas-br",
      versao: "4.0.0",
      node: process.version,
      uptime_s: Math.floor(process.uptime()),
      api_key_ativa: Boolean(API_KEY),
      escopo: "Central empresarial de buscas 360: Puxar Tudo, Receita/IE/NIC.br RDAP, Nome/Email -> CNPJ, PIX SPI, CVM, FIPE, Base Propria, Casos, Historico e Conectores API.",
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

      if (req.method === "GET" && pathname === "/api/puxar-tudo") {
        const q = url.searchParams.get("q") || "";
        const result = await queryEverything360(q);
        return sendProviderResult(res, startMs, "puxar_tudo", q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/empresa/nome") {
        const q = url.searchParams.get("q") || "";
        const uf = url.searchParams.get("uf") || "";
        const cnae = url.searchParams.get("cnae") || "";
        const result = await searchCompanyByName(q, { uf, cnae });
        return sendProviderResult(res, startMs, "empresa_nome", q, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/qsa/")) {
        const cnpj = decodeURIComponent(pathname.slice("/api/qsa/".length));
        const socio = url.searchParams.get("socio") || "";
        const qualificacao = url.searchParams.get("qualificacao") || "";
        const result = await queryQsa(cnpj, { socio, qualificacao });
        return sendProviderResult(res, startMs, "qsa", cnpj, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/ie/")) {
        const cnpj = decodeURIComponent(pathname.slice("/api/ie/".length));
        const result = await queryInscricaoEstadualDetalhada(cnpj);
        return sendProviderResult(res, startMs, "ie", cnpj, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/cpf/")) {
        const cpf = decodeURIComponent(pathname.slice("/api/cpf/".length));
        const nivel = parseNivel(url.searchParams.get("nivel") || "3");
        const baseCheck = validateCpf(cpf);
        if (!baseCheck.ok) {
          return sendProviderResult(res, startMs, "cpf", cpf, { ...baseCheck, cacheStatus: "NONE" }, rateHeaders);
        }
        const cpfDigits = onlyDigits(cpf);
        const baseMatches = searchCustomBase({ q: cpfDigits, limite: 10 });
        const conectoresLista = listConnectors();
        const kycConn = conectoresLista.find((c) => c.id === "kyc_custom");
        const cguConn = conectoresLista.find((c) => c.id === "cgu_transparencia");

        let kycResultado = null;
        let kycErro = null;
        if (kycConn?.configurado && baseCheck.dados.valido) {
          const rKyc = await queryConnector("kyc_custom", { valor: cpfDigits, nivel });
          if (rKyc.ok) {
            kycResultado = rKyc.dados;
            if (kycResultado?.retorno_api_externa && !kycResultado.retorno_api_externa.ok) {
              kycErro = kycResultado.retorno_api_externa.erro || `HTTP ${kycResultado.retorno_api_externa.status}`;
            }
          }
        }
        let cguResultado = null;
        if (cguConn?.configurado && baseCheck.dados.valido) {
          const rCgu = await queryConnector("cgu_transparencia", { valor: cpfDigits });
          if (rCgu.ok) cguResultado = rCgu.dados;
        }

        const kycExternalData = kycResultado?.retorno_api_externa?.ok ? kycResultado.retorno_api_externa.dados : null;
        const fichaBruta = kycExternalData
          ? normalizeKycProfile(kycExternalData)
          : (baseMatches.itens.length > 0 ? normalizeKycProfile(baseMatches.itens[0]) : null);
        const fichaCompleta = applyFichaNivel(fichaBruta, nivel);

        const enriched = {
          ...baseCheck,
          cacheStatus: "NONE",
          dados: {
            ...baseCheck.dados,
            nivel,
            fonte: "RFB Mod-11 + Base Propria" + (kycExternalData || cguResultado ? " + API Propria / Conectores" : ""),
            ficha_completa: fichaCompleta,
            base_propria: {
              total: baseMatches.total,
              itens: baseMatches.itens,
            },
            conectores: {
              kyc_comercial: {
                configurado: Boolean(kycConn?.configurado),
                erro: kycErro,
                resultado: kycResultado,
              },
              cgu_sancoes: {
                configurado: Boolean(cguConn?.configurado),
                resultado: cguResultado,
              },
            },
          },
        };
        return sendProviderResult(res, startMs, "cpf", cpf, enriched, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/email/")) {
        const email = decodeURIComponent(pathname.slice("/api/email/".length));
        const result = await queryEmailCorporate(email);
        return sendProviderResult(res, startMs, "email", email, result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/rdap/cnpj/")) {
        const cnpj = decodeURIComponent(pathname.slice("/api/rdap/cnpj/".length));
        const result = await queryRdapBrEntity(cnpj);
        return sendProviderResult(res, startMs, "rdap_cnpj", cnpj, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/pix/participantes") {
        const q = url.searchParams.get("q") || "";
        const result = await queryPixParticipants(q);
        return sendProviderResult(res, startMs, "pix_participantes", q || "todos", result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/cvm/corretoras") {
        const q = url.searchParams.get("q") || "";
        const result = await queryCvmCorretoras(q);
        return sendProviderResult(res, startMs, "cvm_corretoras", q || "todos", result, rateHeaders);
      }

      if (req.method === "GET" && pathname.startsWith("/api/fipe/veiculos/")) {
        const parts = pathname.slice("/api/fipe/veiculos/".length).split("/").filter(Boolean);
        const tipoFipe = decodeURIComponent(parts[0] || "carros");
        const marcaFipe = decodeURIComponent(parts[1] || "");
        const result = await queryFipeVeiculos(tipoFipe, marcaFipe);
        return sendProviderResult(res, startMs, "fipe_veiculos", `${tipoFipe}/${marcaFipe}`, result, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/base") {
        const q = url.searchParams.get("q") || "";
        const etiqueta = url.searchParams.get("etiqueta") || "";
        const limite = url.searchParams.get("limite") || "30";
        const dados = searchCustomBase({ q, etiqueta, limite });
        return sendProviderResult(res, startMs, "base_admin", q || "lista", { ok: true, status: 200, cacheStatus: "LOCAL", dados }, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/base/importar") {
        const body = await readJsonBody(req, 2_097_152);
        const r = importCustomBase(body);
        return sendProviderResult(res, startMs, "base_admin", body?.etiqueta || "importacao", { ...r, cacheStatus: "LOCAL" }, rateHeaders);
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/base/")) {
        const id = decodeURIComponent(pathname.slice("/api/base/".length));
        const resDel = deleteCustomRecord(id);
        if (resDel === "protected") {
          return sendProviderResult(res, startMs, "base_admin", id, { ok: false, status: 403, cacheStatus: "NONE", erro: "Registros de referencia nao podem ser excluidos." }, rateHeaders);
        }
        if (!resDel) {
          return sendProviderResult(res, startMs, "base_admin", id, { ok: false, status: 404, cacheStatus: "NONE", erro: `Registro '${id}' nao encontrado na Base Propria.` }, rateHeaders);
        }
        return sendProviderResult(res, startMs, "base_admin", id, { ok: true, status: 200, cacheStatus: "LOCAL", dados: { removido: true, id } }, rateHeaders);
      }

      if (req.method === "DELETE" && pathname === "/api/base") {
        const dados = clearImportedBase();
        return sendProviderResult(res, startMs, "base_admin", "limpar", { ok: true, status: 200, cacheStatus: "LOCAL", dados }, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/historico") {
        const limite = url.searchParams.get("limite") || "50";
        const itens = listHistory(limite);
        return sendProviderResult(res, startMs, "historico", "lista", { ok: true, status: 200, cacheStatus: "LOCAL", dados: { total: itens.length, itens } }, rateHeaders);
      }

      if (req.method === "DELETE" && pathname === "/api/historico") {
        const dados = clearHistory();
        return sendProviderResult(res, startMs, "historico", "limpar", { ok: true, status: 200, cacheStatus: "LOCAL", dados }, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/casos") {
        const casos = listCases();
        return sendProviderResult(res, startMs, "casos", "lista", { ok: true, status: 200, cacheStatus: "LOCAL", dados: { total: casos.length, casos } }, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/casos") {
        const body = await readJsonBody(req);
        const r = createCase(body);
        return sendProviderResult(res, startMs, "casos", body?.titulo || "novo", { ...r, cacheStatus: "LOCAL" }, rateHeaders);
      }

      if (req.method === "POST" && pathname.startsWith("/api/casos/") && pathname.endsWith("/item")) {
        const id = decodeURIComponent(pathname.slice("/api/casos/".length, -"/item".length));
        const body = await readJsonBody(req);
        const r = addCaseItem(id, body);
        return sendProviderResult(res, startMs, "casos", id, { ...r, cacheStatus: "LOCAL" }, rateHeaders);
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/casos/")) {
        const id = decodeURIComponent(pathname.slice("/api/casos/".length));
        const okDel = deleteCase(id);
        if (!okDel) {
          return sendProviderResult(res, startMs, "casos", id, { ok: false, status: 404, cacheStatus: "NONE", erro: `Caso '${id}' nao encontrado.` }, rateHeaders);
        }
        return sendProviderResult(res, startMs, "casos", id, { ok: true, status: 200, cacheStatus: "LOCAL", dados: { removido: true, id } }, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/conectores") {
        const conectores = listConnectors();
        return sendProviderResult(res, startMs, "conectores_admin", "lista", { ok: true, status: 200, cacheStatus: "LOCAL", dados: { total: conectores.length, conectores } }, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/conectores") {
        const body = await readJsonBody(req);
        const r = saveConnector(body);
        return sendProviderResult(res, startMs, "conectores_admin", body?.id || "config", { ...r, cacheStatus: "LOCAL" }, rateHeaders);
      }

      if (req.method === "POST" && pathname.startsWith("/api/conectores/") && pathname.endsWith("/consultar")) {
        const id = decodeURIComponent(pathname.slice("/api/conectores/".length, -"/consultar".length));
        const body = await readJsonBody(req);
        const r = await queryConnector(id, body);
        return sendProviderResult(res, startMs, "conector", `${id}:${body?.valor || ""}`, { ...r, cacheStatus: "NONE" }, rateHeaders);
      }

      if (req.method === "GET" && pathname === "/api/kyc/status") {
        const resolved = resolveKycApiOrigin();
        if (!resolved.ok) {
          return sendProviderResult(res, startMs, "kyc_admin", "status", { ok: false, status: 400, cacheStatus: "NONE", erro: resolved.erro }, rateHeaders);
        }
        const health = await proxyKycRequest("/health");
        return sendProviderResult(res, startMs, "kyc_admin", "status", {
          ok: health.ok,
          status: health.status || 200,
          cacheStatus: "NONE",
          dados: {
            origem: resolved.origin,
            health: health.dados || null,
            erro: health.erro || null,
          },
        }, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/kyc/registros") {
        const body = await readJsonBody(req);
        const r = await proxyKycRequest("/registros", { method: "POST", body });
        return sendProviderResult(res, startMs, "kyc_admin", body?.cpf || "registro", { ...r, cacheStatus: "NONE" }, rateHeaders);
      }

      if (req.method === "POST" && pathname === "/api/kyc/registros/importar") {
        const body = await readJsonBody(req);
        const r = await proxyKycRequest("/registros/importar", { method: "POST", body });
        return sendProviderResult(res, startMs, "kyc_admin", "importar", { ...r, cacheStatus: "NONE" }, rateHeaders);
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

        if (tipo === "pix_decode" || tipo === "pix-decode") {
          const r = decodePixPayload(body.valor ?? body.payload);
          return sendProviderResult(res, startMs, "validacao", "pix_decode", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        if (tipo === "cnj") {
          const r = decodeCnjProcess(body.valor ?? body.numero);
          return sendProviderResult(res, startMs, "validacao", "cnj", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        if (tipo === "placa") {
          const r = validatePlate(body.valor ?? body.placa);
          return sendProviderResult(res, startMs, "validacao", "placa", { ...r, cacheStatus: "NONE" }, rateHeaders);
        }

        return sendProviderResult(
          res,
          startMs,
          "validacao",
          tipo || "desconhecido",
          { ok: false, status: 400, cacheStatus: "NONE", erro: "Informe tipo: nfe, boleto, cpf, cnpj, pix, pix_decode, cnj ou placa." },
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

      if (req.method === "GET" && pathname.startsWith("/api/cnpj/") && pathname.endsWith("/ie")) {
        const cnpj = decodeURIComponent(pathname.slice("/api/cnpj/".length, -"/ie".length));
        const result = await queryInscricaoEstadualDetalhada(cnpj);
        return sendProviderResult(res, startMs, "ie", cnpj, result, rateHeaders);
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
          ? "Corpo da requisicao excede 2 MB."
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
  console.log(`SMART CONSULTAS BR v4.0.0 rodando em http://${HOST}:${PORT}`);
});

function shutdown() {
  server.close(() => process.exit(0));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
