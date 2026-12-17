// Persistencia empresarial zero-dependencia: Base Propria (CSV/JSON), Historico, Casos e Conectores BYO-API.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeCnjProcess, validatePlate } from "./business.js";
import { normalizeText, onlyDigits } from "./validators.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");
const BASE_PATH = path.join(DATA_DIR, "base-propria.json");
const HIST_PATH = path.join(DATA_DIR, "historico.json");
const CASOS_PATH = path.join(DATA_DIR, "casos.json");
const CON_PATH = path.join(DATA_DIR, "conectores.json");

const SEED_EMPRESAS = [
  { id: "ref-bb", cnpj: "00000000000191", razao_social: "BANCO DO BRASIL SA", nome: "Banco do Brasil", uf: "DF", municipio: "BRASILIA", dominio: "bb.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-petro", cnpj: "33000167000101", razao_social: "PETROLEO BRASILEIRO S A PETROBRAS", nome: "Petrobras", uf: "RJ", municipio: "RIO DE JANEIRO", dominio: "petrobras.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-totvs", cnpj: "53113791000122", razao_social: "TOTVS S.A.", nome: "Totvs S.A.", uf: "SP", municipio: "SAO PAULO", dominio: "totvs.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-magalu", cnpj: "47960950000121", razao_social: "MAGAZINE LUIZA S/A", nome: "Magazine Luiza", uf: "SP", municipio: "FRANCA", dominio: "magazineluiza.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-intelbras", cnpj: "82901000000127", razao_social: "INTELBRAS S.A. INDUSTRIA DE TELECOMUNICACAO ELETRONICA BRASILEIRA", nome: "Intelbras S.A.", uf: "SC", municipio: "SAO JOSE", dominio: "intelbras.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-localiza", cnpj: "16670085000155", razao_social: "LOCALIZA RENT A CAR SA", nome: "Localiza", uf: "MG", municipio: "BELO HORIZONTE", dominio: "localiza.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-weg", cnpj: "84429695000111", razao_social: "WEG S.A.", nome: "WEG", uf: "SC", municipio: "JARAGUA DO SUL", dominio: "weg.net", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-itau", cnpj: "60701190000104", razao_social: "ITAU UNIBANCO HOLDING S.A.", nome: "Itau Unibanco", uf: "SP", municipio: "SAO PAULO", dominio: "itau.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-bradesco", cnpj: "60746948000112", razao_social: "BANCO BRADESCO SA", nome: "Bradesco", uf: "SP", municipio: "OSASCO", dominio: "bradesco.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-nubank", cnpj: "18236120000158", razao_social: "NU PAGAMENTOS S.A. - INSTITUICAO DE PAGAMENTO", nome: "Nubank", uf: "SP", municipio: "SAO PAULO", dominio: "nubank.com.br", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-vale", cnpj: "33592510000154", razao_social: "VALE S.A.", nome: "Vale", uf: "RJ", municipio: "RIO DE JANEIRO", dominio: "vale.com", etiqueta: "referencia", origem: "referencia" },
  { id: "ref-embraer", cnpj: "07689002000189", razao_social: "EMBRAER S.A.", nome: "Embraer", uf: "SP", municipio: "SAO JOSE DOS CAMPOS", dominio: "embraer.com.br", etiqueta: "referencia", origem: "referencia" },
];

const CONNECTOR_CATALOG = [
  {
    id: "datajud_cnj",
    nome: "DataJud CNJ (Processos Judiciais)",
    categoria: "Juridico",
    descricao: "API Publica oficial do Conselho Nacional de Justica. Sem chave funciona como decodificador oficial Mod-97 + identificacao de tribunal; com APIKey CNJ puxa movimentacoes reais do processo.",
    precisa_base_url: false,
    placeholder_url: "https://api-publica.datajud.cnj.jus.br",
    docs_url: "https://datajud-wiki.cnj.jus.br/api-publica/acesso",
  },
  {
    id: "cgu_transparencia",
    nome: "Portal da Transparencia CGU (CEIS / CNEP)",
    categoria: "Compliance",
    descricao: "Verifica empresas punidas, inidôneas ou suspensas (CEIS/CNEP). Informe sua chave gratuita do portaldatransparencia.gov.br para checagem ao vivo.",
    precisa_base_url: false,
    placeholder_url: "https://api.portaldatransparencia.gov.br/api-de-dados",
    docs_url: "https://api.portaldatransparencia.gov.br/",
  },
  {
    id: "veicular_custom",
    nome: "Conector Veicular (Placa / RENAVAM REST)",
    categoria: "Veicular",
    descricao: "Sem API externa valida sintaxe antiga/Mercosul + busca Base Propria. Informe a URL base e chave da sua API veicular homologada para puxar ficha completa pela placa.",
    precisa_base_url: true,
    placeholder_url: "https://sua-api-veicular.exemplo/v1/placa/{valor}",
    docs_url: null,
  },
  {
    id: "kyc_custom",
    nome: "Conector KYC Comercial (BigDataCorp / InfoSimples / Serpro)",
    categoria: "KYC / Cadastral",
    descricao: "Plug para provedor comercial homologado do cliente (X-API-Key / Bearer) para enriquecimento de CPF, telefone ou cadastro avancado dentro da LGPD.",
    precisa_base_url: true,
    placeholder_url: "https://seu-provedor-kyc.exemplo/v1/consulta?q={valor}",
    docs_url: null,
  },
];

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  ensureDir();
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

// ---------- BASE PROPRIA ----------
function loadBaseRecords() {
  const fromDisk = readJsonSafe(BASE_PATH, null);
  if (Array.isArray(fromDisk) && fromDisk.length > 0) {
    return fromDisk;
  }
  return [...SEED_EMPRESAS];
}

function recordSearchBlob(rec) {
  const parts = [];
  for (const [k, v] of Object.entries(rec || {})) {
    if (v === null || v === undefined) continue;
    parts.push(String(k), String(v));
  }
  const full = normalizeText(parts.join(" "));
  const digits = onlyDigits(parts.join(" "));
  return { full, digits };
}

export function searchCustomBase({ q = "", etiqueta = "", limite = 30 } = {}) {
  const all = loadBaseRecords();
  const lim = Math.min(100, Math.max(1, Number(limite) || 30));
  const tagFilter = normalizeText(etiqueta);
  const qRaw = String(q || "").trim();
  const qNorm = normalizeText(qRaw);
  const qDigits = onlyDigits(qRaw);
  const tokens = qNorm.split(/\s+/).filter(Boolean);

  let pool = all;
  if (tagFilter) {
    pool = pool.filter((item) => normalizeText(item.etiqueta || item.origem || "") === tagFilter);
  }

  if (!qRaw) {
    const sliced = pool.slice(0, lim);
    return {
      total: pool.length,
      total_base: all.length,
      itens: sliced,
    };
  }

  const scored = [];
  for (const item of pool) {
    const blob = recordSearchBlob(item);
    let score = 0;
    if (qDigits.length >= 4 && blob.digits.includes(qDigits)) {
      score += 100;
    }
    const allTokensHit = tokens.length > 0 && tokens.every((t) => blob.full.includes(t));
    if (allTokensHit) score += 60;
    for (const t of tokens) {
      if (blob.full.includes(t)) score += 15;
    }
    if (score > 0) {
      scored.push({ ...item, relevancia_score: score });
    }
  }

  scored.sort((a, b) => b.relevancia_score - a.relevancia_score);
  return {
    total: scored.length,
    total_base: all.length,
    itens: scored.slice(0, lim),
  };
}

function splitCsvLine(line, sep) {
  const cols = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === sep && !inQuotes) {
      cols.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function parseCsvRows(text) {
  const cleanText = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!cleanText) return [];
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const head = lines[0];
  const counts = [
    { sep: ";", c: (head.match(/;/g) || []).length },
    { sep: ",", c: (head.match(/,/g) || []).length },
    { sep: "\t", c: (head.match(/\t/g) || []).length },
  ].sort((a, b) => b.c - a.c);
  const sep = counts[0].c > 0 ? counts[0].sep : ";";

  const headers = splitCsvLine(head, sep).map((h, idx) =>
    normalizeText(h).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || `col_${idx + 1}`
  );

  const rows = [];
  for (let i = 1; i < lines.length && rows.length < 10_000; i += 1) {
    const vals = splitCsvLine(lines[i], sep);
    if (vals.every((v) => !v)) continue;
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = vals[c] ?? "";
    }
    rows.push(obj);
  }
  return rows;
}

export function importCustomBase({ formato = "csv", conteudo = "", etiqueta = "importado", substituir = false } = {}) {
  const raw = String(conteudo || "").trim();
  if (!raw) {
    return { ok: false, status: 400, erro: "Envie conteudo CSV (com cabecalho) ou JSON array para importar." };
  }

  let parsed = [];
  const fmt = String(formato || "csv").toLowerCase();
  if (fmt === "json" || raw.startsWith("[")) {
    try {
      const j = JSON.parse(raw);
      parsed = Array.isArray(j) ? j.slice(0, 10_000) : [];
    } catch {
      return { ok: false, status: 400, erro: "JSON invalido na importacao da Base Propria." };
    }
  } else {
    parsed = parseCsvRows(raw);
  }

  if (!parsed.length) {
    return { ok: false, status: 400, erro: "Nenhum registro valido encontrado (CSV deve ter cabecalho + ao menos 1 linha)." };
  }

  const now = Date.now();
  const tag = String(etiqueta || "importado").trim().slice(0, 40) || "importado";
  const tagged = parsed.map((row, idx) => ({
    ...row,
    id: row.id ? String(row.id) : `imp-${now}-${idx}`,
    etiqueta: tag,
    origem: "importado",
    importado_em: new Date(now).toISOString(),
  }));

  const current = loadBaseRecords();
  const baseKeep = substituir
    ? current.filter((r) => r.origem === "referencia")
    : current;
  const merged = [...tagged, ...baseKeep].slice(0, 15_000);
  writeJsonAtomic(BASE_PATH, merged);

  const colunas = Object.keys(parsed[0] || {});
  return {
    ok: true,
    status: 201,
    dados: {
      importados: tagged.length,
      total_base: merged.length,
      etiqueta: tag,
      colunas,
    },
  };
}

export function deleteCustomRecord(id) {
  const cleanId = String(id || "").trim();
  const all = loadBaseRecords();
  const idx = all.findIndex((r) => r.id === cleanId);
  if (idx < 0) return false;
  if (all[idx].origem === "referencia") return "protected";
  all.splice(idx, 1);
  writeJsonAtomic(BASE_PATH, all);
  return true;
}

export function clearImportedBase() {
  const refs = loadBaseRecords().filter((r) => r.origem === "referencia");
  writeJsonAtomic(BASE_PATH, refs);
  return { total_restante: refs.length };
}

// ---------- HISTORICO ----------
export function logHistory({ modulo = "geral", consulta = "", resumo = "", status = 200, tempo_ms = 0 } = {}) {
  const q = String(consulta || "").trim();
  if (!q) return;
  const hist = readJsonSafe(HIST_PATH, []);
  const arr = Array.isArray(hist) ? hist : [];
  arr.unshift({
    id: `h-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    modulo: String(modulo),
    consulta: q.slice(0, 160),
    resumo: String(resumo || "").slice(0, 220),
    status: Number(status) || 200,
    tempo_ms: Number(tempo_ms) || 0,
    data: new Date().toISOString(),
  });
  writeJsonAtomic(HIST_PATH, arr.slice(0, 150));
}

export function listHistory(limite = 50) {
  const arr = readJsonSafe(HIST_PATH, []);
  const lim = Math.min(150, Math.max(1, Number(limite) || 50));
  return Array.isArray(arr) ? arr.slice(0, lim) : [];
}

export function clearHistory() {
  writeJsonAtomic(HIST_PATH, []);
  return { limpo: true };
}

// ---------- CASOS / PASTAS DE INVESTIGACAO ----------
export function listCases() {
  const arr = readJsonSafe(CASOS_PATH, []);
  return Array.isArray(arr) ? arr : [];
}

export function createCase({ titulo = "", documento_alvo = "", notas = "" } = {}) {
  const cleanTitle = String(titulo || "").trim();
  if (!cleanTitle) {
    return { ok: false, status: 400, erro: "Informe o titulo do caso/dossie." };
  }
  const casos = listCases();
  const item = {
    id: `caso-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    titulo: cleanTitle.slice(0, 120),
    documento_alvo: String(documento_alvo || "").trim().slice(0, 60),
    notas: String(notas || "").trim().slice(0, 600),
    criado_em: new Date().toISOString(),
    itens: [],
  };
  casos.unshift(item);
  writeJsonAtomic(CASOS_PATH, casos.slice(0, 100));
  return { ok: true, status: 201, dados: item };
}

export function addCaseItem(caseId, { modulo = "geral", consulta = "", resumo = "", payload = null } = {}) {
  const casos = listCases();
  const target = casos.find((c) => c.id === caseId);
  if (!target) {
    return { ok: false, status: 404, erro: `Caso '${caseId}' nao encontrado.` };
  }
  target.itens.unshift({
    id: `it-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    modulo: String(modulo),
    consulta: String(consulta || "").slice(0, 160),
    resumo: String(resumo || "").slice(0, 300),
    payload,
    salvo_em: new Date().toISOString(),
  });
  target.itens = target.itens.slice(0, 50);
  writeJsonAtomic(CASOS_PATH, casos);
  return { ok: true, status: 200, dados: target };
}

export function deleteCase(caseId) {
  const casos = listCases();
  const idx = casos.findIndex((c) => c.id === caseId);
  if (idx < 0) return false;
  casos.splice(idx, 1);
  writeJsonAtomic(CASOS_PATH, casos);
  return true;
}

// ---------- CONECTORES BYO-API ----------
function readConnectorSecrets() {
  const raw = readJsonSafe(CON_PATH, {});
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

function maskSecret(val) {
  const s = String(val || "").trim();
  if (!s) return null;
  if (s.length <= 4) return "****";
  return `****${s.slice(-4)}`;
}

export function listConnectors() {
  const saved = readConnectorSecrets();
  return CONNECTOR_CATALOG.map((meta) => {
    const cfg = saved[meta.id] || {};
    const hasKey = Boolean(String(cfg.api_key || "").trim());
    const hasUrl = Boolean(String(cfg.base_url || "").trim());
    return {
      ...meta,
      configurado: meta.precisa_base_url ? (hasUrl || hasKey) : hasKey,
      tem_chave: hasKey,
      chave_mascarada: maskSecret(cfg.api_key),
      base_url: hasUrl ? cfg.base_url : null,
      atualizado_em: cfg.atualizado_em || null,
    };
  });
}

export function saveConnector({ id, api_key, base_url } = {}) {
  const meta = CONNECTOR_CATALOG.find((c) => c.id === id);
  if (!meta) {
    return { ok: false, status: 400, erro: `Conector '${id}' desconhecido.` };
  }
  const saved = readConnectorSecrets();
  const prev = saved[id] || {};
  const cleanKey = api_key !== undefined ? String(api_key || "").trim() : (prev.api_key || "");
  const cleanUrl = base_url !== undefined ? String(base_url || "").trim() : (prev.base_url || "");

  if (!cleanKey && !cleanUrl) {
    delete saved[id];
  } else {
    saved[id] = {
      api_key: cleanKey,
      base_url: cleanUrl,
      atualizado_em: new Date().toISOString(),
    };
  }
  writeJsonAtomic(CON_PATH, saved);
  return {
    ok: true,
    status: 200,
    dados: listConnectors().find((c) => c.id === id),
  };
}

async function callCustomRestConnector(cfg, valor) {
  const baseUrl = String(cfg.base_url || "").trim();
  if (!baseUrl) return null;
  let targetUrl = baseUrl;
  if (targetUrl.includes("{valor}")) {
    targetUrl = targetUrl.replaceAll("{valor}", encodeURIComponent(valor));
  } else {
    const sep = targetUrl.includes("?") ? "&" : "?";
    targetUrl = `${targetUrl}${sep}q=${encodeURIComponent(valor)}`;
  }

  const headers = { Accept: "application/json", "User-Agent": "ConsultaBR/4.0" };
  if (cfg.api_key) {
    headers["X-API-Key"] = cfg.api_key;
    headers.Authorization = `Bearer ${cfg.api_key}`;
  }

  const res = await fetch(targetUrl, { headers, signal: AbortSignal.timeout(8000) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { ok: res.ok, status: res.status, dados: json };
}

export async function queryConnector(id, { valor = "" } = {}) {
  const meta = CONNECTOR_CATALOG.find((c) => c.id === id);
  if (!meta) {
    return { ok: false, status: 400, erro: `Conector '${id}' nao existe.` };
  }
  const cleanVal = String(valor || "").trim();
  if (!cleanVal) {
    return { ok: false, status: 400, erro: "Informe o valor de consulta para o conector." };
  }

  const cfg = readConnectorSecrets()[id] || {};

  if (id === "datajud_cnj") {
    const npu = decodeCnjProcess(cleanVal);
    if (!npu.ok) return npu;
    const alias = npu.dados.datajud_alias;
    const key = String(cfg.api_key || "").trim();

    if (!key) {
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: false,
          aviso: "Chave DataJud nao configurada — exibindo decodificacao oficial CNJ Mod-97 e tribunal.",
          npu: npu.dados,
          processos: [],
        },
      };
    }

    if (!alias) {
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: true,
          aviso: `Tribunal ${npu.dados.tribunal_sigla} nao possui endpoint publico DataJud mapeado para consulta direta.`,
          npu: npu.dados,
          processos: [],
        },
      };
    }

    try {
      const url = `https://api-publica.datajud.cnj.jus.br/api_publica_${alias}/_search`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `APIKey ${key}`,
        },
        body: JSON.stringify({
          query: { match: { numeroProcesso: npu.dados.numero_limpo } },
        }),
        signal: AbortSignal.timeout(8000),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        return {
          ok: true,
          status: 200,
          dados: {
            conector: id,
            conector_ativo: true,
            erro_remoto: `DataJud retornou HTTP ${res.status}`,
            npu: npu.dados,
            processos: [],
          },
        };
      }
      const hits = Array.isArray(json?.hits?.hits) ? json.hits.hits.map((h) => h._source) : [];
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: true,
          npu: npu.dados,
          total_processos: hits.length,
          processos: hits,
        },
      };
    } catch (err) {
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: true,
          erro_remoto: String(err?.message || err),
          npu: npu.dados,
          processos: [],
        },
      };
    }
  }

  if (id === "cgu_transparencia") {
    const digits = onlyDigits(cleanVal);
    if (digits.length !== 14 && digits.length !== 11) {
      return { ok: false, status: 400, erro: "Informe CNPJ (14d) ou CPF (11d) para consultar sancoes CGU." };
    }
    const baseHits = searchCustomBase({ q: digits, limite: 10 }).itens;
    const key = String(cfg.api_key || "").trim();

    if (!key) {
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: false,
          aviso: "Configure sua chave gratuita do Portal da Transparencia CGU em Conectores para consultar CEIS/CNEP ao vivo.",
          consulta: digits,
          base_propria: baseHits,
          ceis: [],
          cnep: [],
        },
      };
    }

    try {
      const hdr = { "chave-api-dados": key, Accept: "application/json" };
      const [rCeis, rCnep] = await Promise.all([
        fetch(`https://api.portaldatransparencia.gov.br/api-de-dados/ceis?codigoSancionado=${digits}&pagina=1`, { headers: hdr, signal: AbortSignal.timeout(7000) }),
        fetch(`https://api.portaldatransparencia.gov.br/api-de-dados/cnep?codigoSancionado=${digits}&pagina=1`, { headers: hdr, signal: AbortSignal.timeout(7000) }),
      ]);
      const ceis = rCeis.ok ? await rCeis.json().catch(() => []) : [];
      const cnep = rCnep.ok ? await rCnep.json().catch(() => []) : [];
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: true,
          consulta: digits,
          ceis_http: rCeis.status,
          cnep_http: rCnep.status,
          ceis: Array.isArray(ceis) ? ceis : [],
          cnep: Array.isArray(cnep) ? cnep : [],
          base_propria: baseHits,
        },
      };
    } catch (err) {
      return {
        ok: true,
        status: 200,
        dados: {
          conector: id,
          conector_ativo: true,
          erro_remoto: String(err?.message || err),
          consulta: digits,
          base_propria: baseHits,
          ceis: [],
          cnep: [],
        },
      };
    }
  }

  if (id === "veicular_custom") {
    const placaRes = validatePlate(cleanVal);
    if (!placaRes.ok) return placaRes;
    const baseHits = searchCustomBase({ q: placaRes.dados.placa, limite: 10 }).itens;
    let externo = null;
    if (cfg.base_url) {
      try { externo = await callCustomRestConnector(cfg, placaRes.dados.placa); }
      catch (e) { externo = { ok: false, erro: String(e?.message || e) }; }
    }
    return {
      ok: true,
      status: 200,
      dados: {
        conector: id,
        conector_ativo: Boolean(cfg.base_url),
        aviso: cfg.base_url
          ? undefined
          : "API Veicular externa nao configurada — exibindo validacao oficial Mercosul/Cinza + Base Propria.",
        placa: placaRes.dados,
        base_propria: baseHits,
        retorno_api_externa: externo,
      },
    };
  }

  // kyc_custom
  const baseHits = searchCustomBase({ q: cleanVal, limite: 15 }).itens;
  let externo = null;
  if (cfg.base_url) {
    try { externo = await callCustomRestConnector(cfg, cleanVal); }
    catch (e) { externo = { ok: false, erro: String(e?.message || e) }; }
  }
  return {
    ok: true,
    status: 200,
    dados: {
      conector: id,
      conector_ativo: Boolean(cfg.base_url),
      aviso: cfg.base_url
        ? undefined
        : "Conector KYC comercial nao configurado — exibindo resultados indexados na sua Base Propria.",
      consulta: cleanVal,
      base_propria: baseHits,
      retorno_api_externa: externo,
    },
  };
}
