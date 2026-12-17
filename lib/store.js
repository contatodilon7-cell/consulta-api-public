// Armazenamento local: base de estudos com ranking de relevancia + catalogo publico de BINs.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  findForbiddenKey,
  guessScheme,
  luhnCheck,
  normalizeText,
  onlyDigits,
} from "./validators.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, "..", "data");
const REGISTROS_PATH = path.join(DATA_DIR, "registros.json");
const BINS_PATH = path.join(DATA_DIR, "bins-br.json");

function loadRegistros() {
  try {
    const raw = fs.readFileSync(REGISTROS_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRegistros(records) {
  const tmpPath = `${REGISTROS_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2), "utf8");
  fs.renameSync(tmpPath, REGISTROS_PATH);
}

function loadBinsDb() {
  const raw = fs.readFileSync(BINS_PATH, "utf8");
  const parsed = JSON.parse(raw);
  return parsed?.bins || {};
}

export function listRecords({ q = "", categoria = "" } = {}) {
  const records = loadRegistros();
  const qNorm = normalizeText(q);
  const catNorm = normalizeText(categoria);

  const byCat = records.filter((rec) => {
    if (!catNorm) return true;
    return normalizeText(rec.categoria).includes(catNorm);
  });

  if (!qNorm) {
    return byCat;
  }

  const rawTokens = qNorm.split(/\s+/).filter(Boolean);
  const tokens = rawTokens.filter((t) => t.length >= 2);
  const activeTokens = tokens.length > 0 ? tokens : rawTokens;

  const scored = [];
  for (const rec of byCat) {
    const titleNorm = normalizeText(rec.titulo);
    const catFieldNorm = normalizeText(rec.categoria);
    const tagsArr = Array.isArray(rec.tags) ? rec.tags.map(normalizeText) : [normalizeText(rec.tags)];
    const contentNorm = normalizeText(rec.conteudo);

    let pts = 0;
    if (titleNorm === qNorm) pts += 100;
    else if (titleNorm.includes(qNorm)) pts += 50;

    if (catFieldNorm.includes(qNorm)) pts += 20;

    for (const tok of activeTokens) {
      if (titleNorm.includes(tok)) pts += 25;
      if (tagsArr.some((tg) => tg === tok)) pts += 35;
      else if (tagsArr.some((tg) => tg.includes(tok))) pts += 18;
      if (catFieldNorm.includes(tok)) pts += 15;
      if (contentNorm.includes(tok)) pts += 10;
    }

    if (pts > 0) {
      const maxTheoretical = 50 + activeTokens.length * 70;
      const pct = Math.min(100, Math.max(10, Math.round((pts / maxTheoretical) * 100)));
      scored.push({
        ...rec,
        relevancia_score: titleNorm.includes(qNorm) || tagsArr.includes(qNorm) ? Math.max(pct, 82) : pct,
        _pts: pts,
      });
    }
  }

  scored.sort((a, b) => b._pts - a._pts);
  return scored.map(({ _pts, ...rest }) => rest);
}

export function createRecord({ titulo, categoria = "Geral", tags = [], conteudo }) {
  const cleanTitle = String(titulo || "").trim();
  const cleanContent = String(conteudo || "").trim();
  const cleanCategory = String(categoria || "Geral").trim() || "Geral";

  if (!cleanTitle || !cleanContent) {
    return {
      ok: false,
      status: 400,
      erro: "Campos obrigatorios: titulo e conteudo.",
    };
  }

  const parsedTags = Array.isArray(tags)
    ? tags.map((t) => String(t).trim()).filter(Boolean)
    : String(tags || "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

  const records = loadRegistros();
  const novo = {
    id: crypto.randomUUID(),
    titulo: cleanTitle,
    categoria: cleanCategory,
    tags: parsedTags,
    conteudo: cleanContent,
    criadoEm: new Date().toISOString(),
  };

  records.unshift(novo);
  saveRegistros(records);
  return { ok: true, status: 201, registro: novo };
}

export function deleteRecord(id) {
  const target = String(id || "").trim();
  if (!target) return false;
  const records = loadRegistros();
  const next = records.filter((r) => r.id !== target);
  if (next.length === records.length) return false;
  saveRegistros(next);
  return true;
}

export function lookupBin(rawBin) {
  const digits = onlyDigits(rawBin);
  if (!digits) {
    return { ok: false, status: 400, erro: "Informe uma BIN com 6 a 8 digitos." };
  }
  if (digits.length >= 13) {
    return {
      ok: false,
      status: 400,
      erro: "Numero completo de cartao nao e aceito na consulta de BIN. Use apenas 6 a 8 digitos.",
      dica: "Para testar o checksum Luhn academico, use GET /api/security/luhn?pan= ou POST /api/security/flow com test_pan.",
    };
  }
  if (digits.length < 6 || digits.length > 8) {
    return { ok: false, status: 400, erro: "BIN invalida: informe exatamente 6, 7 ou 8 digitos." };
  }

  const bins = loadBinsDb();
  const candidates = [digits.slice(0, 8), digits.slice(0, 6), digits];
  let matchedKey = null;
  let matchType = null;
  let record = null;

  for (const key of candidates) {
    if (bins[key]) {
      matchedKey = key;
      matchType = key.length === 8 ? "8d_exata" : "6d_exata";
      record = bins[key];
      break;
    }
  }

  if (!record) {
    for (const [key, item] of Object.entries(bins)) {
      if (digits.startsWith(key) || key.startsWith(digits.slice(0, 6))) {
        matchedKey = key;
        matchType = "prefixo";
        record = item;
        break;
      }
    }
  }

  if (record) {
    return {
      ok: true,
      status: 200,
      dados: {
        bin: digits,
        bin_matched: matchedKey,
        match: matchType,
        origem: "catalogo_local",
        bandeira: record.scheme,
        tipo: record.type,
        nivel: record.brand,
        banco: record.bank,
        banco_completo: record.bank_name,
        pais: record.country,
        pais_nome: record.country_name,
        pre_pago: Boolean(record.prepaid),
        observacao: record.product_hint || null,
        escopo: "Metadados publicos apenas. Nao realiza checagem live/fail, CVV, saldo ou autorizacao.",
      },
    };
  }

  const scheme = guessScheme(digits);
  return {
    ok: true,
    status: 200,
    dados: {
      bin: digits,
      bin_matched: null,
      match: "nenhum",
      origem: "heuristica_bandeira",
      bandeira: scheme,
      tipo: "desconhecido",
      nivel: "desconhecido",
      banco: "Nao catalogado na base local",
      banco_completo: null,
      pais: null,
      pais_nome: null,
      pre_pago: null,
      observacao: "Fora do catalogo local; apenas identificacao inicial de bandeira pelo prefixo.",
      escopo: "Metadados publicos apenas. Nao realiza checagem live/fail, CVV, saldo ou autorizacao.",
    },
  };
}

export function listBins({ q = "" } = {}) {
  const bins = loadBinsDb();
  const qNorm = normalizeText(q);
  const items = Object.entries(bins).map(([bin, info]) => ({
    bin,
    bandeira: info.scheme,
    tipo: info.type,
    nivel: info.brand,
    banco: info.bank,
    banco_completo: info.bank_name,
    pais: info.country,
    pre_pago: Boolean(info.prepaid),
    observacao: info.product_hint || null,
  }));

  if (!qNorm) return items;
  return items.filter((item) =>
    normalizeText(
      [item.bin, item.bandeira, item.tipo, item.nivel, item.banco, item.banco_completo, item.observacao].join(" ")
    ).includes(qNorm)
  );
}

export function securityFlow(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, erro: "Corpo JSON invalido." };
  }

  const forbidden = findForbiddenKey(body);
  if (forbidden) {
    return {
      ok: false,
      status: 403,
      erro: "escopo_bloqueado",
      detalhe: `Campo '${forbidden}' nao e permitido. Esta API faz apenas estudo academico (metadados publicos + Luhn + consistencia), sem checker live/fail, CVV ou gateway.`,
    };
  }

  const binRes = lookupBin(body.bin);
  if (!binRes.ok) {
    return binRes;
  }

  const meta = binRes.dados;
  const checks = [];
  let consistent = true;

  const compareField = (label, claimedRaw, actualRaw) => {
    if (!claimedRaw) return;
    const claimed = normalizeText(claimedRaw);
    const actual = normalizeText(actualRaw || "");
    const bate = Boolean(actual && (actual.includes(claimed) || claimed.includes(actual)));
    if (!bate) consistent = false;
    checks.push({
      campo: label,
      informado: String(claimedRaw),
      catalogo: actualRaw || "desconhecido",
      bate,
    });
  };

  compareField("banco", body.claimed_bank, `${meta.banco} ${meta.banco_completo || ""}`.trim());
  compareField("bandeira", body.claimed_scheme, meta.bandeira);
  compareField("nivel", body.claimed_level || body.claimed_brand, meta.nivel);
  compareField("pais", body.claimed_country, meta.pais);

  let luhn = null;
  if (body.test_pan) {
    luhn = luhnCheck(body.test_pan);
    if (!luhn.ok) {
      return { ok: false, status: 400, erro: luhn.error };
    }
  }

  return {
    ok: true,
    status: 200,
    dados: {
      metadados_bin: meta,
      consistencia: {
        verificado: checks.length > 0,
        tudo_bate: checks.length > 0 ? consistent : null,
        comparacoes: checks,
      },
      luhn_teste: luhn,
      aviso: "Fluxo academico concluido. Nenhuma transacao real ou checagem live/fail foi executada.",
    },
  };
}
