// Provedores publicos multi-fonte v4.0: Receita/IE, NIC.br RDAP, BCB SGS, PIX SPI, CVM, FIPE, E-mail, Lote 50 e Puxar Tudo 360.
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import {
  decodeBoleto,
  decodeCnjProcess,
  decodeNfeKey,
  decodePixPayload,
  validateCpf,
  validatePlate,
} from "./business.js";
import { TtlCache } from "./cache.js";
import { queryConnector, searchCustomBase } from "./databank.js";
import {
  detectQueryType,
  extractDomain,
  isPrivateIp,
  isValidCnpj,
  normalizeText,
  onlyDigits,
  VALID_UFS,
} from "./validators.js";
import { listBins, listRecords, lookupBin } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SYNC_PATH = path.join(__dirname, "..", "data", "sync-state.json");

const USER_AGENT = "ConsultaBR/3.0 (estudo-e-empresarial; Node22)";
export const cache = new TtlCache(1000);

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FIFTEEN_MIN_MS = 900_000;
const TEN_MIN_MS = 600_000;
const FIVE_MIN_MS = 300_000;
const TWO_MIN_MS = 120_000;

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "hotmail.com", "outlook.com", "live.com", "yahoo.com", "yahoo.com.br",
  "uol.com.br", "bol.com.br", "terra.com.br", "icloud.com", "me.com", "msn.com", "proton.me", "protonmail.com",
]);

async function fetchJson(url, timeoutMs = 8000) {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    return { ok: res.ok, status: res.status, data, raw: text, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      status: 504,
      data: null,
      latencyMs: Date.now() - start,
      error:
        err?.name === "TimeoutError"
          ? "Tempo limite excedido na fonte externa."
          : String(err?.message || err),
    };
  }
}

async function cached(cacheKey, ttlMs, fn) {
  const hit = cache.get(cacheKey);
  if (hit !== null) {
    return { ...hit, cacheStatus: "HIT" };
  }
  const result = await fn();
  if (result.ok) {
    cache.set(cacheKey, result, ttlMs);
  }
  return { ...result, cacheStatus: "MISS" };
}

function stripHtml(str) {
  return String(str || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}

function formatSchemeName(raw) {
  const low = String(raw || "").trim().toLowerCase();
  if (low === "visa") return "Visa";
  if (low === "mastercard") return "Mastercard";
  if (low === "elo") return "Elo";
  if (low.includes("amex") || low.includes("american express")) return "American Express";
  if (!low) return "Desconhecida";
  return low.charAt(0).toUpperCase() + low.slice(1);
}

function formatTier(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return "Standard";
  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

export function computeConfidence(tipo, dados) {
  if (!dados || typeof dados !== "object") {
    return { score: 0, nivel: "baixo", fonte_oficial: false, campos_preenchidos: 0 };
  }

  let filled = 0;
  for (const val of Object.values(dados)) {
    if (val !== null && val !== undefined && val !== "" && (!Array.isArray(val) || val.length > 0)) {
      filled += 1;
    }
  }

  const fonteStr = String(dados.fonte || dados.origem || "").toLowerCase();
  const fonteOficial =
    fonteStr.includes("brasilapi") ||
    fonteStr.includes("receita") ||
    fonteStr.includes("cnpj.ws") ||
    fonteStr.includes("viacep") ||
    fonteStr.includes("ibge") ||
    fonteStr.includes("banco central") ||
    fonteStr.includes("cvm") ||
    fonteStr.includes("rdap") ||
    fonteStr.includes("registro.br") ||
    fonteStr.includes("node dns") ||
    fonteStr.includes("catalogo_local");

  let score = fonteOficial ? 92 : 80;
  if (tipo === "bin" && dados.origem === "heuristica_bandeira") score = 50;
  else if (tipo === "bin" && dados.origem === "handyapi_publico") score = 84;
  else if (tipo === "bin" && dados.origem === "catalogo_local") score = 96;
  else if (tipo === "cep" && dados.coordenadas) score = 98;
  else if (tipo === "cnpj" && dados.qsa_count > 0) score = 98;
  else if (tipo === "dominio" && dados.tls) score = 96;
  else if (tipo === "fotos") score = (dados.fotos || []).length > 0 ? 90 : 40;
  else if (
    ["score", "dossie", "bcb", "validacao", "lote", "atualizacoes", "puxar_tudo", "empresa_nome", "email", "rdap_cnpj", "pix_participantes", "cvm_corretoras", "fipe_veiculos", "base_propria", "conector"].includes(tipo)
  ) {
    score = 96;
  }
  else if (tipo === "geral") {
    const hits =
      (dados.resumo?.local_encontrados || 0) +
      (dados.resumo?.bancos_encontrados || 0) +
      (dados.resumo?.bins_encontrados || 0) +
      (dados.resumo?.ncm_encontrados || 0) +
      (dados.resumo?.wikipedia_encontrados || 0);
    score = hits > 0 ? 88 : 45;
  }

  const nivel = score >= 80 ? "alto" : score >= 55 ? "medio" : "baixo";
  return { score, nivel, fonte_oficial: fonteOficial, campos_preenchidos: filled };
}

// 1. CEP (3 fontes em cascata + coordenadas/mapa)
export async function queryCep(rawCep) {
  const cep = onlyDigits(rawCep);
  if (cep.length !== 8) {
    return {
      ok: false,
      status: 400,
      erro: "CEP invalido. Informe exatamente 8 digitos (ex: 01001-000).",
      cacheStatus: "NONE",
    };
  }

  return cached(`cep:${cep}`, HOUR_MS, async () => {
    const br = await fetchJson(`https://brasilapi.com.br/api/cep/v2/${cep}`);
    if (br.ok && br.data) {
      const coords = br.data.location?.coordinates;
      const lat = coords?.latitude || null;
      const lng = coords?.longitude || null;
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "BrasilAPI v2",
          cep: br.data.cep || cep,
          logradouro: br.data.street || "",
          bairro: br.data.neighborhood || "",
          cidade: br.data.city || "",
          uf: br.data.state || "",
          ibge: null,
          ddd: null,
          coordenadas: lat && lng ? { lat: Number(lat), lng: Number(lng) } : null,
          mapa_url: lat && lng ? `https://www.google.com/maps?q=${lat},${lng}` : null,
        },
      };
    }

    const via = await fetchJson(`https://viacep.com.br/ws/${cep}/json/`);
    if (via.ok && via.data && !via.data.erro) {
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "ViaCEP (fallback)",
          cep: onlyDigits(via.data.cep || cep),
          logradouro: via.data.logradouro || "",
          bairro: via.data.bairro || "",
          cidade: via.data.localidade || "",
          uf: via.data.uf || "",
          ibge: via.data.ibge || null,
          ddd: via.data.ddd || null,
          coordenadas: null,
          mapa_url: null,
        },
      };
    }

    const awe = await fetchJson(`https://cep.awesomeapi.com.br/json/${cep}`);
    if (awe.ok && awe.data && awe.data.cep) {
      const lat = awe.data.lat ? Number(awe.data.lat) : null;
      const lng = awe.data.lng ? Number(awe.data.lng) : null;
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "AwesomeAPI CEP (fallback)",
          cep: onlyDigits(awe.data.cep || cep),
          logradouro: awe.data.address || "",
          bairro: awe.data.district || "",
          cidade: awe.data.city || "",
          uf: awe.data.state || "",
          ibge: awe.data.city_ibge || null,
          ddd: awe.data.ddd || null,
          coordenadas: lat && lng ? { lat, lng } : null,
          mapa_url: lat && lng ? `https://www.google.com/maps?q=${lat},${lng}` : null,
        },
      };
    }

    return {
      ok: false,
      status: 404,
      erro: `CEP ${cep} nao encontrado nas bases publicas (BrasilAPI, ViaCEP, AwesomeAPI).`,
    };
  });
}

// 2. CNPJ completo (BrasilAPI -> MinhaReceita -> CNPJ.ws) + Inscricao Estadual
function formatCnpjData(d, fonte, cnpj) {
  const telefones = [d.ddd_telefone_1, d.ddd_telefone_2]
    .map((t) => String(t || "").trim())
    .filter(Boolean);

  const qsa = Array.isArray(d.qsa)
    ? d.qsa.map((s) => ({
        nome: s.nome_socio || "",
        qualificacao: s.qualificacao_socio || "",
        data_entrada: s.data_entrada_sociedade || "",
        faixa_etaria: s.faixa_etaria || "",
      }))
    : [];

  const cnaesSec = Array.isArray(d.cnaes_secundarios)
    ? d.cnaes_secundarios.map((c) => ({
        codigo: c.codigo,
        descricao: c.descricao,
      }))
    : [];

  return {
    fonte,
    cnpj: d.cnpj || cnpj,
    razao_social: d.razao_social || "",
    nome_fantasia: d.nome_fantasia || "",
    situacao: d.descricao_situacao_cadastral || "",
    data_situacao: d.data_situacao_cadastral || "",
    motivo_situacao: d.descricao_motivo_situacao_cadastral || "",
    data_inicio: d.data_inicio_atividade || "",
    natureza_juridica: d.natureza_juridica || "",
    porte: d.porte || "",
    capital_social: d.capital_social ?? null,
    opcao_simples: d.opcao_pelo_simples ?? null,
    opcao_mei: d.opcao_pelo_mei ?? null,
    cnae_principal: {
      codigo: d.cnae_fiscal ?? null,
      descricao: d.cnae_fiscal_descricao || "",
    },
    cnaes_secundarios: cnaesSec,
    endereco: {
      logradouro: [d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(" "),
      numero: d.numero || "",
      complemento: d.complemento || "",
      bairro: d.bairro || "",
      cep: d.cep || "",
      municipio: d.municipio || "",
      uf: d.uf || "",
    },
    telefones,
    email: d.email || null,
    qsa,
    qsa_count: qsa.length,
  };
}

function formatCnpjWsData(w, cnpj) {
  const est = w.estabelecimento || {};
  const telefones = [
    est.ddd1 && est.telefone1 ? `${est.ddd1}${est.telefone1}` : "",
    est.ddd2 && est.telefone2 ? `${est.ddd2}${est.telefone2}` : "",
  ].filter(Boolean);
  const qsa = Array.isArray(w.socios)
    ? w.socios.map((s) => ({
        nome: s.nome || "",
        qualificacao: s.qualificacao_socio?.descricao || "",
        data_entrada: s.data_entrada || "",
        faixa_etaria: s.faixa_etaria || "",
      }))
    : [];
  const cnaesSec = Array.isArray(est.atividades_secundarias)
    ? est.atividades_secundarias.map((c) => ({ codigo: c.id, descricao: c.descricao }))
    : [];

  return {
    fonte: "CNPJ.ws / Receita Federal (fallback)",
    cnpj: est.cnpj || cnpj,
    razao_social: w.razao_social || "",
    nome_fantasia: est.nome_fantasia || "",
    situacao: est.situacao_cadastral || "",
    data_situacao: est.data_situacao_cadastral || "",
    motivo_situacao: est.motivo_situacao_cadastral?.descricao || "",
    data_inicio: est.data_inicio_atividade || "",
    natureza_juridica: w.natureza_juridica?.descricao || "",
    porte: w.porte?.descricao || "",
    capital_social: w.capital_social ? Number(w.capital_social) : null,
    opcao_simples: w.simples?.simples === "Sim",
    opcao_mei: w.simples?.mei === "Sim",
    cnae_principal: {
      codigo: est.atividade_principal?.id ?? null,
      descricao: est.atividade_principal?.descricao || "",
    },
    cnaes_secundarios: cnaesSec,
    endereco: {
      logradouro: [est.tipo_logradouro, est.logradouro].filter(Boolean).join(" "),
      numero: est.numero || "",
      complemento: est.complemento || "",
      bairro: est.bairro || "",
      cep: est.cep || "",
      municipio: est.cidade?.nome || "",
      uf: est.estado?.sigla || "",
    },
    telefones,
    email: est.email || null,
    qsa,
    qsa_count: qsa.length,
  };
}

export async function fetchInscricaoEstadual(cnpj) {
  const clean = onlyDigits(cnpj);
  if (clean.length !== 14) return [];
  const hit = cache.get(`ie:${clean}`);
  if (hit !== null) return hit;

  const res = await fetchJson(`https://publica.cnpj.ws/cnpj/${clean}`, 4500);
  const rawList = res.ok && Array.isArray(res.data?.estabelecimento?.inscricoes_estaduais)
    ? res.data.estabelecimento.inscricoes_estaduais
    : [];

  const list = rawList.map((ie) => ({
    inscricao_estadual: ie.inscricao_estadual || "",
    ativo: Boolean(ie.ativo),
    uf: ie.estado?.sigla || "",
    atualizado_em: ie.atualizado_em || null,
  }));

  if (res.ok) cache.set(`ie:${clean}`, list, DAY_MS);
  return list;
}

export async function queryCnpj(rawCnpj) {
  const cnpj = onlyDigits(rawCnpj);
  if (!isValidCnpj(cnpj)) {
    return {
      ok: false,
      status: 400,
      erro: "CNPJ invalido pelo digito verificador (modulo 11). Confira os 14 digitos.",
      cacheStatus: "NONE",
    };
  }

  return cached(`cnpj:${cnpj}`, HOUR_MS, async () => {
    const br = await fetchJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`, 10_000);
    if (br.ok && br.data) {
      return {
        ok: true,
        status: 200,
        dados: formatCnpjData(br.data, "BrasilAPI / Receita Federal", cnpj),
      };
    }

    const mr = await fetchJson(`https://minhareceita.org/${cnpj}`, 10_000);
    if (mr.ok && mr.data && mr.data.cnpj) {
      return {
        ok: true,
        status: 200,
        dados: formatCnpjData(mr.data, "MinhaReceita / Receita Federal (fallback)", cnpj),
      };
    }

    const ws = await fetchJson(`https://publica.cnpj.ws/cnpj/${cnpj}`, 10_000);
    if (ws.ok && ws.data && ws.data.estabelecimento) {
      return {
        ok: true,
        status: 200,
        dados: formatCnpjWsData(ws.data, cnpj),
      };
    }

    if (br.status === 429 || mr.status === 429 || ws.status === 429) {
      return {
        ok: false,
        status: 429,
        erro: "Fontes publicas de CNPJ atingiram limite temporario. Tente novamente em instantes.",
      };
    }

    return {
      ok: false,
      status: br.status === 404 && mr.status === 404 ? 404 : 502,
      erro:
        br.status === 404 && mr.status === 404
          ? `CNPJ ${cnpj} nao encontrado na Receita Federal.`
          : br.error || mr.error || ws.error || `Falha ao consultar CNPJ (HTTP ${br.status}).`,
    };
  });
}

export async function queryQsa(rawCnpj, { socio = "", qualificacao = "" } = {}) {
  const cnpjRes = await queryCnpj(rawCnpj);
  if (!cnpjRes.ok) return cnpjRes;

  const d = cnpjRes.dados;
  const rawQsa = Array.isArray(d.qsa) ? d.qsa : [];
  const socioNorm = normalizeText(socio);
  const qualNorm = normalizeText(qualificacao);

  const socios = rawQsa.map((s) => {
    const doc = String(s.cnpj_cpf_do_socio || "");
    const qual = String(s.qualificacao_socio || "");
    const isPj = doc.replace(/\D/g, "").length >= 12 || /pessoa juridica|empresa|ltda|s\.a\./i.test(qual);
    return {
      nome_socio: s.nome_socio || "",
      qualificacao_socio: qual,
      tipo_socio: isPj ? "PJ" : "PF",
      documento_mascarado: doc || null,
      data_entrada_sociedade: s.data_entrada_sociedade || null,
      faixa_etaria: s.faixa_etaria || null,
      pais: s.pais || "BRASIL",
      representante_legal: s.nome_representante_legal || null,
      qualificacao_representante: s.qualificacao_representante_legal || null,
    };
  });

  const filtrados = socios.filter((s) => {
    if (socioNorm && !normalizeText(s.nome_socio).includes(socioNorm)) return false;
    if (qualNorm && !normalizeText(s.qualificacao_socio).includes(qualNorm)) return false;
    return true;
  });

  const administradores = socios.filter((s) =>
    /administrador|diretor|presidente|gerente|titular/i.test(s.qualificacao_socio)
  ).length;

  return {
    ok: true,
    status: 200,
    cacheStatus: cnpjRes.cacheStatus || "MISS",
    dados: {
      fonte: `${d.fonte} (QSA dedicado)`,
      cnpj: d.cnpj,
      cnpj_formatado: d.cnpj_formatado,
      razao_social: d.razao_social,
      situacao_cadastral: d.situacao_cadastral,
      natureza_juridica: d.natureza_juridica,
      porte: d.porte,
      capital_social: d.capital_social,
      resumo_societario: {
        total_socios: socios.length,
        total_filtrado: filtrados.length,
        socios_pf: socios.filter((s) => s.tipo_socio === "PF").length,
        socios_pj: socios.filter((s) => s.tipo_socio === "PJ").length,
        administradores,
      },
      filtros: { socio: socio || null, qualificacao: qualificacao || null },
      qsa: filtrados,
    },
  };
}

export async function queryInscricaoEstadualDetalhada(rawCnpj) {
  const cnpj = onlyDigits(rawCnpj);
  if (!isValidCnpj(cnpj)) {
    return {
      ok: false,
      status: 400,
      erro: "CNPJ invalido pelo digito verificador (modulo 11). Confira os 14 digitos.",
      cacheStatus: "NONE",
    };
  }

  return cached(`ie_detalhe:${cnpj}`, HOUR_MS, async () => {
    const [ieList, cnpjRes] = await Promise.all([
      fetchInscricaoEstadual(cnpj),
      queryCnpj(cnpj),
    ]);

    if (!cnpjRes.ok && ieList.length === 0) {
      return cnpjRes;
    }

    const ativas = ieList.filter((i) => i.ativo);
    const inativas = ieList.filter((i) => !i.ativo);
    const d = cnpjRes.ok ? cnpjRes.dados : {};

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "CNPJ.ws (SINTEGRA/SEFAZ) + Receita Federal",
        cnpj,
        cnpj_formatado: d.cnpj_formatado || cnpj,
        razao_social: d.razao_social || null,
        situacao_cadastral: d.situacao_cadastral || null,
        uf_sede: d.uf || null,
        municipio_sede: d.municipio || null,
        possui_ie_ativa: ativas.length > 0,
        resumo_ie: {
          total: ieList.length,
          ativas: ativas.length,
          inativas: inativas.length,
          ufs: [...new Set(ieList.map((i) => i.uf).filter(Boolean))],
        },
        inscricoes_estaduais: ieList,
      },
    };
  });
}

// 3. BIN metadados publicos (catalogo local BR + fallback global HandyAPI)
export async function queryBin(rawBin) {
  const local = lookupBin(rawBin);
  if (!local.ok) {
    return { ...local, cacheStatus: "NONE" };
  }

  if (local.dados.origem === "catalogo_local") {
    return { ...local, cacheStatus: "LOCAL" };
  }

  const bin6 = onlyDigits(rawBin).slice(0, 6);
  const digits = onlyDigits(rawBin);

  return cached(`bin:${bin6}`, DAY_MS, async () => {
    const ext = await fetchJson(`https://data.handyapi.com/bin/${bin6}`, 6000);
    if (ext.ok && ext.data && ext.data.Status === "SUCCESS") {
      const d = ext.data;
      return {
        ok: true,
        status: 200,
        dados: {
          bin: digits,
          bin_matched: bin6,
          match: "6d_externa",
          origem: "handyapi_publico",
          bandeira: formatSchemeName(d.Scheme),
          tipo: d.Type ? String(d.Type).toLowerCase() : "desconhecido",
          nivel: formatTier(d.CardTier),
          banco: d.Issuer || "Nao informado",
          banco_completo: d.Issuer || null,
          pais: d.Country?.A2 || null,
          pais_nome: d.Country?.Name || null,
          pre_pago: null,
          luhn_prefixo: typeof d.Luhn === "boolean" ? d.Luhn : null,
          observacao: "Obtido via base publica global de BINs.",
          escopo: "Metadados publicos apenas. Nao realiza checagem live/fail, CVV, saldo ou autorizacao.",
        },
      };
    }

    return { ok: true, status: 200, dados: local.dados };
  });
}

// 4. DDD, Bancos, Feriados, Taxas, UF
export async function queryDdd(rawDdd) {
  const ddd = onlyDigits(rawDdd);
  if (ddd.length !== 2 || Number(ddd) < 11 || Number(ddd) > 99) {
    return { ok: false, status: 400, erro: "DDD invalido. Informe 2 digitos entre 11 e 99.", cacheStatus: "NONE" };
  }

  return cached(`ddd:${ddd}`, HOUR_MS, async () => {
    const res = await fetchJson(`https://brasilapi.com.br/api/ddd/v1/${ddd}`);
    if (res.ok && res.data) {
      const cities = Array.isArray(res.data.cities) ? res.data.cities : [];
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "BrasilAPI",
          ddd,
          uf: res.data.state || "",
          total_cidades: cities.length,
          cidades: cities,
        },
      };
    }
    return { ok: false, status: 404, erro: `DDD ${ddd} nao encontrado.` };
  });
}

export async function getAllBanks() {
  return cached("banks:all", HOUR_MS, async () => {
    const res = await fetchJson("https://brasilapi.com.br/api/banks/v1", 10_000);
    if (res.ok && Array.isArray(res.data)) {
      return { ok: true, status: 200, dados: res.data };
    }
    return { ok: false, status: 502, erro: res.error || "Falha ao carregar lista de bancos da BrasilAPI." };
  });
}

export async function queryBankByCode(rawCode) {
  const digits = onlyDigits(rawCode);
  if (!digits) {
    return { ok: false, status: 400, erro: "Informe o codigo COMPE do banco (ex: 001, 237, 341).", cacheStatus: "NONE" };
  }
  const codeNum = Number(digits);

  return cached(`bank:${codeNum}`, HOUR_MS, async () => {
    const listRes = await getAllBanks();
    if (listRes.ok) {
      const match = listRes.dados.find((b) => Number(b.code) === codeNum);
      if (match) {
        return {
          ok: true,
          status: 200,
          dados: {
            fonte: "BrasilAPI (COMPE / ISPB)",
            codigo: match.code,
            nome: match.name,
            nome_completo: match.fullName,
            ispb: match.ispb,
          },
        };
      }
    }

    const single = await fetchJson(`https://brasilapi.com.br/api/banks/v1/${codeNum}`);
    if (single.ok && single.data) {
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "BrasilAPI (COMPE / ISPB)",
          codigo: single.data.code,
          nome: single.data.name,
          nome_completo: single.data.fullName,
          ispb: single.data.ispb,
        },
      };
    }

    return { ok: false, status: 404, erro: `Banco codigo ${digits} nao encontrado.` };
  });
}

export async function searchBanks(term) {
  const listRes = await getAllBanks();
  if (!listRes.ok) {
    return { ok: false, status: listRes.status, erro: listRes.erro, cacheStatus: listRes.cacheStatus };
  }
  const qNorm = normalizeText(term);
  const filtered = !qNorm
    ? listRes.dados.slice(0, 30)
    : listRes.dados
        .filter((b) => normalizeText([b.code, b.name, b.fullName, b.ispb].join(" ")).includes(qNorm))
        .slice(0, 15);

  return {
    ok: true,
    status: 200,
    cacheStatus: listRes.cacheStatus,
    dados: {
      fonte: "BrasilAPI (COMPE / ISPB)",
      total_encontrado: filtered.length,
      bancos: filtered.map((b) => ({
        codigo: b.code,
        nome: b.name,
        nome_completo: b.fullName,
        ispb: b.ispb,
      })),
    },
  };
}

export async function queryFeriados(rawYear) {
  const year = onlyDigits(rawYear);
  const num = Number(year);
  if (year.length !== 4 || num < 1900 || num > 2199) {
    return { ok: false, status: 400, erro: "Informe um ano valido com 4 digitos (1900-2199).", cacheStatus: "NONE" };
  }

  return cached(`feriados:${year}`, HOUR_MS, async () => {
    const res = await fetchJson(`https://brasilapi.com.br/api/feriados/v1/${year}`);
    if (res.ok && Array.isArray(res.data)) {
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "BrasilAPI",
          ano: num,
          total: res.data.length,
          feriados: res.data,
        },
      };
    }
    return { ok: false, status: res.status === 404 ? 404 : 502, erro: `Feriados de ${year} nao disponiveis.` };
  });
}

export async function queryTaxas() {
  return cached("taxas:br", HOUR_MS, async () => {
    const res = await fetchJson("https://brasilapi.com.br/api/taxas/v1");
    if (res.ok && Array.isArray(res.data)) {
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "BrasilAPI / Banco Central",
          taxas: res.data,
        },
      };
    }
    return { ok: false, status: 502, erro: res.error || "Falha ao consultar taxas oficiais." };
  });
}

// Banco Central do Brasil SGS Oficial (SELIC, IPCA, IGP-M, PTAX)
export async function queryBcbSeries() {
  return cached("bcb:sgs", HOUR_MS, async () => {
    const defs = [
      { id: 432, codigo: "SELIC", nome: "Taxa Selic Meta", unidade: "% a.a." },
      { id: 433, codigo: "IPCA", nome: "IPCA Mensal", unidade: "% a.m." },
      { id: 189, codigo: "IGPM", nome: "IGP-M Mensal", unidade: "% a.m." },
      { id: 1, codigo: "PTAX", nome: "Dolar PTAX Oficial", unidade: "R$" },
    ];

    const settled = await Promise.allSettled(
      defs.map((d) =>
        fetchJson(`https://api.bcb.gov.br/dados/serie/bcdata.sgs.${d.id}/dados/ultimos/6?formato=json`, 7000)
      )
    );

    const indicadores = [];
    for (let i = 0; i < defs.length; i += 1) {
      const def = defs[i];
      const res = settled[i]?.status === "fulfilled" ? settled[i].value : null;
      const rows = res?.ok && Array.isArray(res.data) ? res.data : [];
      const latest = rows.length > 0 ? rows[rows.length - 1] : null;
      indicadores.push({
        serie_sgs: def.id,
        codigo: def.codigo,
        nome: def.nome,
        unidade: def.unidade,
        valor_atual: latest ? Number(String(latest.valor).replace(",", ".")) : null,
        data_referencia: latest?.data || null,
        historico: rows.map((r) => ({ data: r.data, valor: Number(String(r.valor).replace(",", ".")) })),
      });
    }

    const okAny = indicadores.some((ind) => ind.valor_atual !== null);
    if (!okAny) {
      return { ok: false, status: 502, erro: "Falha ao consultar series oficiais do Banco Central (SGS)." };
    }

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "Banco Central do Brasil (SGS Oficial)",
        atualizado_em: new Date().toISOString(),
        indicadores,
      },
    };
  });
}

export async function queryUf(rawSigla) {
  const sigla = String(rawSigla || "").trim().toUpperCase();
  if (!VALID_UFS.has(sigla)) {
    return { ok: false, status: 400, erro: "Sigla de UF invalida. Use 2 letras (ex: SP, RJ, MG).", cacheStatus: "NONE" };
  }

  return cached(`uf:${sigla}`, HOUR_MS, async () => {
    const [ufRes, munRes] = await Promise.all([
      fetchJson(`https://brasilapi.com.br/api/ibge/uf/v1/${sigla}`),
      fetchJson(`https://brasilapi.com.br/api/ibge/municipios/v1/${sigla}`),
    ]);

    if (!ufRes.ok || !ufRes.data) {
      return { ok: false, status: 404, erro: `UF ${sigla} nao encontrada no IBGE.` };
    }

    const municipios = Array.isArray(munRes.data) ? munRes.data.map((m) => m.nome) : [];
    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "BrasilAPI / IBGE",
        sigla: ufRes.data.sigla,
        nome: ufRes.data.nome,
        regiao: ufRes.data.regiao?.nome || "",
        total_municipios: municipios.length,
        amostra_municipios: municipios.slice(0, 20),
      },
    };
  });
}

// 5. Dominio: DNS completo + Registro.br / RDAP + Certificado TLS + HTTP HEAD
function inspectTlsCertificate(domain, timeoutMs = 4000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const socket = tls.connect(
      {
        host: domain,
        port: 443,
        servername: domain,
        rejectUnauthorized: false,
      },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          const proto = socket.getProtocol() || null;
          if (!cert || !cert.valid_to) {
            socket.destroy();
            finish(null);
            return;
          }
          const validToMs = Date.parse(cert.valid_to);
          const diasRestantes = Number.isFinite(validToMs)
            ? Math.floor((validToMs - Date.now()) / DAY_MS)
            : null;
          finish({
            emissor: cert.issuer?.O || cert.issuer?.CN || "Desconhecido",
            titular_cn: cert.subject?.CN || domain,
            valido_de: cert.valid_from || null,
            valido_ate: cert.valid_to || null,
            dias_restantes: diasRestantes,
            protocolo_tls: proto,
          });
        } catch {
          finish(null);
        } finally {
          socket.destroy();
        }
      }
    );

    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      finish(null);
    });

    socket.on("error", () => {
      socket.destroy();
      finish(null);
    });
  });
}

async function inspectHttpHead(domain) {
  try {
    const res = await fetch(`https://${domain}`, {
      method: "HEAD",
      redirect: "manual",
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(3500),
    });
    return {
      http_status: res.status,
      servidor: res.headers.get("server") || null,
      hsts: Boolean(res.headers.get("strict-transport-security")),
    };
  } catch {
    return null;
  }
}

function parseRdapBrDomain(d) {
  if (!d || typeof d !== "object") return null;
  const ents = Array.isArray(d.entities) ? d.entities : [];
  const ownerEnt =
    ents.find((e) => Array.isArray(e.roles) && e.roles.includes("registrant")) ||
    ents.find((e) => Array.isArray(e.publicIds) && e.publicIds.some((p) => p.type === "cnpj"));

  const cnpjRaw = ownerEnt?.publicIds?.find((p) => p.type === "cnpj")?.identifier || ownerEnt?.handle || "";
  const titularCnpj = onlyDigits(cnpjRaw);
  const vcard = Array.isArray(ownerEnt?.vcardArray?.[1]) ? ownerEnt.vcardArray[1] : [];
  const titularRazao = vcard.find((x) => x[0] === "fn")?.[3] || null;

  const subEnts = Array.isArray(ownerEnt?.entities) ? ownerEnt.entities : ents;
  const adminEnt = subEnts.find((e) => Array.isArray(e.roles) && (e.roles.includes("administrative") || e.roles.includes("technical")));
  const adminVcard = Array.isArray(adminEnt?.vcardArray?.[1]) ? adminEnt.vcardArray[1] : [];
  const adminNome = adminVcard.find((x) => x[0] === "fn")?.[3] || null;
  const adminEmail = adminVcard.find((x) => x[0] === "email")?.[3] || null;

  const events = {};
  for (const ev of Array.isArray(d.events) ? d.events : []) {
    if (ev.eventAction && ev.eventDate) events[ev.eventAction] = ev.eventDate;
  }

  return {
    dominio: d.ldhName || d.handle || null,
    status: Array.isArray(d.status) ? d.status : [],
    titular_razao_social: titularRazao,
    titular_cnpj: titularCnpj.length === 14 ? titularCnpj : null,
    documento_bruto: cnpjRaw || null,
    responsavel_admin: adminEnt ? { handle: adminEnt.handle || null, nome: adminNome, email: adminEmail } : null,
    eventos: {
      criacao: events.registration || null,
      alteracao: events["last changed"] || null,
      expiracao: events.expiration || null,
    },
    nameservers: Array.isArray(d.nameservers) ? d.nameservers.map((n) => n.ldhName).filter(Boolean) : [],
  };
}

export async function queryRdapBrDomain(rawDomain) {
  const domain = extractDomain(rawDomain);
  if (!domain || !domain.endsWith(".br")) return null;
  const hit = cache.get(`rdapbr:dom:${domain}`);
  if (hit !== null) return hit;

  const res = await fetchJson(`https://rdap.registro.br/domain/${encodeURIComponent(domain)}`, 5000);
  if (!res.ok || !res.data) return null;
  const parsed = parseRdapBrDomain(res.data);
  if (parsed) cache.set(`rdapbr:dom:${domain}`, parsed, HOUR_MS);
  return parsed;
}

export async function queryRdapBrEntity(rawCnpj) {
  const cnpj = onlyDigits(rawCnpj);
  if (!isValidCnpj(cnpj)) {
    return { ok: false, status: 400, erro: "CNPJ invalido para consulta NIC.br RDAP.", cacheStatus: "NONE" };
  }

  return cached(`rdapbr:ent:${cnpj}`, HOUR_MS, async () => {
    const res = await fetchJson(`https://rdap.registro.br/entity/${cnpj}`, 5500);
    if (!res.ok || !res.data) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        erro: res.status === 404
          ? `CNPJ ${cnpj} nao possui cadastro de entidade detentora de dominio no NIC.br.`
          : res.error || `Falha no RDAP NIC.br (HTTP ${res.status}).`,
      };
    }

    const d = res.data;
    const vc = Array.isArray(d.vcardArray?.[1]) ? d.vcardArray[1] : [];
    const razao = vc.find((x) => x[0] === "fn")?.[3] || null;
    const contatos = (Array.isArray(d.entities) ? d.entities : []).map((sub) => {
      const svc = Array.isArray(sub.vcardArray?.[1]) ? sub.vcardArray[1] : [];
      return {
        handle: sub.handle || null,
        roles: sub.roles || [],
        nome: svc.find((x) => x[0] === "fn")?.[3] || null,
        email: svc.find((x) => x[0] === "email")?.[3] || null,
      };
    });
    const eventos = {};
    for (const ev of Array.isArray(d.events) ? d.events : []) {
      if (ev.eventAction && ev.eventDate) eventos[ev.eventAction] = ev.eventDate;
    }

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "NIC.br / Registro.br RDAP Oficial",
        handle: d.handle || cnpj,
        razao_social: razao,
        documento: d.publicIds?.[0]?.identifier || cnpj,
        contatos,
        eventos: {
          criacao: eventos.registration || null,
          alteracao: eventos["last changed"] || null,
        },
        self_url: d.links?.[0]?.href || `https://rdap.registro.br/entity/${cnpj}`,
      },
    };
  });
}

export async function queryDomain(rawDomain) {
  const domain = extractDomain(rawDomain);
  if (!domain) {
    return { ok: false, status: 400, erro: "Dominio invalido (ex: bb.com.br, google.com).", cacheStatus: "NONE" };
  }

  return cached(`dns:${domain}`, FIVE_MIN_MS, async () => {
    const isBr = domain.endsWith(".br");
    const tasks = [
      dns.resolve4(domain),
      dns.resolve6(domain),
      dns.resolveCname(domain),
      dns.resolveMx(domain),
      dns.resolveNs(domain),
      dns.resolveTxt(domain),
      dns.resolveSoa(domain),
      isBr
        ? fetchJson(`https://brasilapi.com.br/api/registrobr/v1/${encodeURIComponent(domain)}`, 6000)
        : fetchJson(`https://rdap.org/domain/${encodeURIComponent(domain)}`, 6000),
      isBr ? queryRdapBrDomain(domain) : Promise.resolve(null),
      dns.resolveTxt(`_dmarc.${domain}`),
    ];

    const settled = await Promise.allSettled(tasks);
    const val = (idx) => (settled[idx]?.status === "fulfilled" ? settled[idx].value : null);

    const a = val(0) || [];
    const aaaa = val(1) || [];
    const cname = val(2) || [];
    const mx = (val(3) || []).sort((x, y) => x.priority - y.priority);
    const ns = val(4) || [];
    const txt = (val(5) || []).map((chunks) => chunks.join("")).slice(0, 10);
    const soa = val(6) || null;
    const regRaw = val(7);
    const rdapBr = val(8);
    const dmarcTxt = (val(9) || []).map((chunks) => chunks.join(""));

    let registroBr = null;
    let rdap = null;
    if (isBr && regRaw?.ok && regRaw.data) {
      registroBr = {
        status: regRaw.data.status || "",
        expira_em: regRaw.data["expires-at"] || "",
        servidores_dns: regRaw.data.hosts || [],
        sugestoes: regRaw.data.suggestions || [],
      };
    } else if (!isBr && regRaw?.ok && regRaw.data) {
      const d = regRaw.data;
      const events = Array.isArray(d.events)
        ? d.events.map((ev) => ({ acao: ev.eventAction, data: ev.eventDate }))
        : [];
      const registrarEnt = Array.isArray(d.entities)
        ? d.entities.find((e) => Array.isArray(e.roles) && e.roles.includes("registrar"))
        : null;
      const registrarNome = registrarEnt?.vcardArray?.[1]?.find((x) => x[0] === "fn")?.[3] || null;
      rdap = {
        status: Array.isArray(d.status) ? d.status : [],
        registrador: registrarNome,
        eventos: events,
      };
    }

    const allIps = [...a, ...aaaa];
    const hasPublicIp = allIps.length > 0 && !allIps.some(isPrivateIp);
    let tlsInfo = null;
    let httpInfo = null;

    if (hasPublicIp) {
      const [tlsRes, headRes] = await Promise.allSettled([
        inspectTlsCertificate(domain),
        inspectHttpHead(domain),
      ]);
      tlsInfo = tlsRes.status === "fulfilled" ? tlsRes.value : null;
      httpInfo = headRes.status === "fulfilled" ? headRes.value : null;
    }

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: isBr ? "Node DNS + Registro.br RDAP + TLS" : "Node DNS + RDAP + TLS",
        dominio: domain,
        registros: { a, aaaa, cname, mx, ns, txt, soa, dmarc: dmarcTxt },
        registro_br: registroBr,
        rdap_br: rdapBr,
        rdap,
        tls: tlsInfo,
        http: httpInfo,
      },
    };
  });
}

// 6. IP (ipwho.is + fallback ipapi.co + PTR)
export async function queryIp(rawIp) {
  const ip = String(rawIp || "").trim();
  if (net.isIP(ip) === 0) {
    return { ok: false, status: 400, erro: "Endereco IPv4 ou IPv6 invalido.", cacheStatus: "NONE" };
  }

  if (isPrivateIp(ip)) {
    return {
      ok: true,
      status: 200,
      cacheStatus: "NONE",
      dados: {
        fonte: "Classificacao local RFC",
        ip,
        versao: net.isIP(ip),
        escopo: "privado_ou_reservado",
        nota: "IP privado, loopback ou reservado (RFC 1918 / link-local). Sem geolocalizacao publica.",
      },
    };
  }

  return cached(`ip:${ip}`, FIVE_MIN_MS, async () => {
    const [geoRes, ptrRes, rdapIpRes] = await Promise.allSettled([
      fetchJson(`https://ipwho.is/${encodeURIComponent(ip)}`),
      dns.reverse(ip),
      fetchJson(`https://rdap.registro.br/ip/${encodeURIComponent(ip)}`, 4000),
    ]);

    const ptr = ptrRes.status === "fulfilled" ? ptrRes.value : [];
    const geo = geoRes.status === "fulfilled" && geoRes.value.ok ? geoRes.value.data : null;

    let blocoRdap = null;
    if (rdapIpRes.status === "fulfilled" && rdapIpRes.value.ok && rdapIpRes.value.data) {
      const rd = rdapIpRes.value.data;
      const regEnt = Array.isArray(rd.entities) ? rd.entities.find((e) => Array.isArray(e.roles) && e.roles.includes("registrant")) : null;
      const vc = Array.isArray(regEnt?.vcardArray?.[1]) ? regEnt.vcardArray[1] : [];
      const titular = vc.find((x) => x[0] === "fn")?.[3] || null;
      const cnpjTit = onlyDigits(regEnt?.publicIds?.find((p) => p.type === "cnpj")?.identifier || regEnt?.handle || "");
      const techEnt = Array.isArray(rd.entities) ? rd.entities.find((e) => Array.isArray(e.roles) && (e.roles.includes("technical") || e.roles.includes("abuse"))) : null;
      const techVc = Array.isArray(techEnt?.vcardArray?.[1]) ? techEnt.vcardArray[1] : [];
      blocoRdap = {
        cidr: rd.handle || null,
        asn_ou_nome: rd.name || null,
        pais: rd.country || null,
        titular,
        cnpj_titular: cnpjTit.length === 14 ? cnpjTit : null,
        contato_tecnico: techVc.find((x) => x[0] === "fn")?.[3] || techEnt?.handle || null,
      };
    }

    if (geo && geo.success !== false) {
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: blocoRdap ? "ipwho.is + NIC.br RDAP + DNS PTR" : "ipwho.is + DNS PTR",
          ip,
          versao: net.isIP(ip),
          escopo: "publico",
          pais: geo.country || null,
          codigo_pais: geo.country_code || null,
          regiao: geo.region || null,
          cidade: geo.city || null,
          latitude: geo.latitude ?? null,
          longitude: geo.longitude ?? null,
          fuso: geo.timezone?.id || null,
          asn: geo.connection?.asn || null,
          organizacao: geo.connection?.org || null,
          provedor: geo.connection?.isp || null,
          ptr_reverso: ptr,
          bloco_rdap: blocoRdap,
        },
      };
    }

    const fb = await fetchJson(`https://ipapi.co/${encodeURIComponent(ip)}/json/`);
    if (fb.ok && fb.data && !fb.data.error) {
      return {
        ok: true,
        status: 200,
        dados: {
          fonte: "ipapi.co + DNS PTR (fallback)",
          ip,
          versao: net.isIP(ip),
          escopo: "publico",
          pais: fb.data.country_name || null,
          codigo_pais: fb.data.country_code || null,
          regiao: fb.data.region || null,
          cidade: fb.data.city || null,
          latitude: fb.data.latitude ?? null,
          longitude: fb.data.longitude ?? null,
          fuso: fb.data.timezone || null,
          asn: fb.data.asn || null,
          organizacao: fb.data.org || null,
          provedor: fb.data.org || null,
          ptr_reverso: ptr,
          bloco_rdap: blocoRdap,
        },
      };
    }

    return {
      ok: false,
      status: 502,
      erro: geo?.message || `Falha ao consultar dados publicos do IP ${ip}.`,
    };
  });
}

// 7. Cambio em tempo real (AwesomeAPI)
export async function queryCambio() {
  return cached("cambio:br", TWO_MIN_MS, async () => {
    const res = await fetchJson(
      "https://economia.awesomeapi.com.br/json/last/USD-BRL,EUR-BRL,GBP-BRL,BTC-BRL"
    );
    if (!res.ok || !res.data) {
      return { ok: false, status: 502, erro: res.error || "Falha ao consultar cotacoes em AwesomeAPI." };
    }

    const moedas = Object.values(res.data).map((m) => ({
      par: `${m.code}/${m.codein}`,
      codigo: m.code,
      nome: m.name,
      compra: Number(m.bid),
      venda: Number(m.ask),
      maxima: Number(m.high),
      minima: Number(m.low),
      variacao_pct: Number(m.pctChange),
      atualizado_em: m.create_date,
    }));

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "AwesomeAPI Cotacoes",
        moedas,
      },
    };
  });
}

// 8. NCM (BrasilAPI)
export async function queryNcm(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) {
    return { ok: false, status: 400, erro: "Informe um codigo NCM (8 digitos) ou descricao do produto.", cacheStatus: "NONE" };
  }
  const digits = onlyDigits(q);
  const isCode = digits.length === 8 && /^\d{4}\.?\d{2}\.?\d{2}$/.test(q);

  return cached(`ncm:${normalizeText(q)}`, HOUR_MS, async () => {
    const url = isCode
      ? `https://brasilapi.com.br/api/ncm/v1/${digits}`
      : `https://brasilapi.com.br/api/ncm/v1?search=${encodeURIComponent(q)}`;
    const res = await fetchJson(url);

    if (!res.ok || !res.data) {
      return { ok: false, status: res.status === 404 ? 404 : 502, erro: `Nenhum NCM encontrado para '${q}'.` };
    }

    const list = Array.isArray(res.data) ? res.data.slice(0, 20) : [res.data];
    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "BrasilAPI / NCM",
        termo: q,
        total: list.length,
        itens: list.map((item) => ({
          codigo: item.codigo,
          descricao: item.descricao,
          data_inicio: item.data_inicio,
          ato_legal: item.tipo_ato ? `${item.tipo_ato} ${item.numero_ato}/${item.ano_ato}` : null,
        })),
      },
    };
  });
}

// 9. FIPE (BrasilAPI)
export async function queryFipeMarcas(rawTipo = "carros") {
  const tipo = ["carros", "motos", "caminhoes"].includes(rawTipo) ? rawTipo : "carros";
  return cached(`fipe:marcas:${tipo}`, HOUR_MS, async () => {
    const res = await fetchJson(`https://brasilapi.com.br/api/fipe/marcas/v1/${tipo}`);
    if (!res.ok || !Array.isArray(res.data)) {
      return { ok: false, status: 502, erro: res.error || "Falha ao listar marcas FIPE." };
    }
    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "BrasilAPI / Tabela FIPE",
        tipo,
        total: res.data.length,
        marcas: res.data,
      },
    };
  });
}

export async function queryFipePreco(rawCodigo) {
  const codigo = String(rawCodigo || "").trim();
  if (!codigo) {
    return { ok: false, status: 400, erro: "Informe o codigo FIPE (ex: 001004-9).", cacheStatus: "NONE" };
  }
  return cached(`fipe:preco:${codigo}`, HOUR_MS, async () => {
    const res = await fetchJson(
      `https://brasilapi.com.br/api/fipe/preco/v1/${encodeURIComponent(codigo)}`
    );
    if (!res.ok || !Array.isArray(res.data)) {
      return {
        ok: false,
        status: res.status === 404 ? 404 : 502,
        erro: `Codigo FIPE '${codigo}' nao encontrado.`,
      };
    }
    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "BrasilAPI / Tabela FIPE",
        codigo_fipe: codigo,
        resultados: res.data,
      },
    };
  });
}

export async function queryFipeVeiculos(rawTipo = "carros", rawMarca) {
  const tipo = ["carros", "motos", "caminhoes"].includes(rawTipo) ? rawTipo : "carros";
  const marca = String(rawMarca || "").trim();
  if (!marca) {
    return { ok: false, status: 400, erro: "Informe o codigo da marca FIPE (ex: 21).", cacheStatus: "NONE" };
  }
  return cached(`fipe:veiculos:${tipo}:${marca}`, HOUR_MS, async () => {
    const res = await fetchJson(`https://brasilapi.com.br/api/fipe/veiculos/v1/${tipo}/${encodeURIComponent(marca)}`, 8000);
    if (!res.ok || !Array.isArray(res.data)) {
      return { ok: false, status: res.status === 404 ? 404 : 502, erro: `Modelos FIPE para marca '${marca}' nao encontrados.` };
    }
    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "BrasilAPI / Tabela FIPE",
        tipo,
        codigo_marca: marca,
        total: res.data.length,
        veiculos: res.data,
      },
    };
  });
}

// 9B. Participantes PIX SPI (Banco Central / BrasilAPI) e Corretoras CVM
export async function queryPixParticipants(rawQuery = "") {
  const allRes = await cached("pix:participants:all", HOUR_MS, async () => {
    const res = await fetchJson("https://brasilapi.com.br/api/pix/v1/participants", 10_000);
    if (!res.ok || !Array.isArray(res.data)) {
      return { ok: false, status: 502, erro: res.error || "Falha ao listar participantes PIX do BCB." };
    }
    return { ok: true, status: 200, dados: res.data };
  });
  if (!allRes.ok) return allRes;

  let qNorm = normalizeText(rawQuery);
  if (qNorm === "nubank") qNorm = "nu pagamentos";
  const qDigits = onlyDigits(rawQuery);
  const matches = !qNorm
    ? allRes.dados.slice(0, 40)
    : allRes.dados
        .filter((p) => {
          const blob = normalizeText([p.ispb, p.nome, p.nome_reduzido, p.modalidade_participacao, p.tipo_participacao].join(" "));
          return blob.includes(qNorm) || (qDigits.length >= 4 && String(p.ispb || "").includes(qDigits));
        })
        .slice(0, 40);

  return {
    ok: true,
    status: 200,
    cacheStatus: allRes.cacheStatus,
    dados: {
      fonte: "Banco Central do Brasil / PIX SPI (BrasilAPI)",
      total_geral: allRes.dados.length,
      total_encontrado: matches.length,
      itens: matches,
    },
  };
}

export async function queryCvmCorretoras(rawQuery = "") {
  const allRes = await cached("cvm:corretoras:all", HOUR_MS, async () => {
    const res = await fetchJson("https://brasilapi.com.br/api/cvm/corretoras/v1", 10_000);
    if (!res.ok || !Array.isArray(res.data)) {
      return { ok: false, status: 502, erro: res.error || "Falha ao consultar corretoras registradas na CVM." };
    }
    return { ok: true, status: 200, dados: res.data };
  });
  if (!allRes.ok) return allRes;

  let qNorm = normalizeText(rawQuery);
  if (qNorm === "nubank") qNorm = "nu pagamentos";
  const qDigits = onlyDigits(rawQuery);
  const matches = !qNorm
    ? allRes.dados.slice(0, 40)
    : allRes.dados
        .filter((c) => {
          const blob = normalizeText([c.cnpj, c.nome_social, c.nome_comercial, c.municipio, c.uf, c.status].join(" "));
          return blob.includes(qNorm) || (qDigits.length >= 6 && onlyDigits(c.cnpj).includes(qDigits));
        })
        .slice(0, 40);

  return {
    ok: true,
    status: 200,
    cacheStatus: allRes.cacheStatus,
    dados: {
      fonte: "CVM / BrasilAPI",
      total_geral: allRes.dados.length,
      total_encontrado: matches.length,
      itens: matches,
    },
  };
}

// 10. Wikipedia PT
export async function queryWiki(rawTerm) {
  const term = String(rawTerm || "").trim();
  if (!term) {
    return { ok: false, status: 400, erro: "Informe um termo para buscar na Wikipedia.", cacheStatus: "NONE" };
  }

  return cached(`wiki:${normalizeText(term)}`, FIVE_MIN_MS, async () => {
    const searchUrl = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      term
    )}&srlimit=5&format=json&utf8=1`;
    const searchRes = await fetchJson(searchUrl);

    if (!searchRes.ok || !searchRes.data?.query?.search) {
      return {
        ok: false,
        status: 502,
        erro: searchRes.error || "Falha ao consultar Wikipedia PT.",
      };
    }

    const hits = searchRes.data.query.search.map((item) => ({
      titulo: item.title,
      resumo_busca: stripHtml(item.snippet),
      url: `https://pt.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, "_"))}`,
    }));

    let destaque = null;
    if (hits.length > 0) {
      const topTitle = hits[0].titulo.replace(/ /g, "_");
      const sumRes = await fetchJson(
        `https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle)}`
      );
      if (sumRes.ok && sumRes.data) {
        destaque = {
          titulo: sumRes.data.title || hits[0].titulo,
          descricao: sumRes.data.description || "",
          extrato: sumRes.data.extract || "",
          url: sumRes.data.content_urls?.desktop?.page || hits[0].url,
        };
      }
    }

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "Wikipedia PT",
        termo: term,
        total_resultados: hits.length,
        destaque,
        resultados: hits,
      },
    };
  });
}

// 11. Fotos Publicas (Openverse + Wikipedia PT pageimages)
export async function queryFotos(rawTerm, rawLimit = 12) {
  const term = String(rawTerm || "").trim();
  if (!term) {
    return {
      ok: false,
      status: 400,
      erro: "Informe um tema para buscar fotos publicas (ex: Brasilia, Banco do Brasil, Servidor).",
      cacheStatus: "NONE",
    };
  }
  const limite = Math.min(20, Math.max(1, Number(rawLimit) || 12));

  return cached(`fotos:${normalizeText(term)}:${limite}`, TEN_MIN_MS, async () => {
    const ovUrl = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(term)}&page_size=${Math.min(
      limite,
      12
    )}`;
    const wpUrl = `https://pt.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
      term
    )}&gsrlimit=6&prop=pageimages&piprop=thumbnail|original&pithumbsize=480&format=json`;

    const [ovRes, wpRes] = await Promise.allSettled([
      fetchJson(ovUrl, 7000),
      fetchJson(wpUrl, 6000),
    ]);

    const items = [];
    const seen = new Set();

    if (wpRes.status === "fulfilled" && wpRes.value.ok && wpRes.value.data?.query?.pages) {
      for (const p of Object.values(wpRes.value.data.query.pages)) {
        if (!p?.thumbnail?.source) continue;
        const fullUrl = p.original?.source || p.thumbnail.source;
        if (seen.has(fullUrl)) continue;
        seen.add(fullUrl);
        items.push({
          titulo: p.title || term,
          thumb: p.thumbnail.source,
          url: fullUrl,
          largura: p.original?.width || p.thumbnail.width || null,
          altura: p.original?.height || p.thumbnail.height || null,
          autor: "Wikimedia / Wikipedia",
          licenca: "CC / Dominio Publico",
          fonte: "Wikipedia PT",
          pagina_origem: `https://pt.wikipedia.org/wiki/${encodeURIComponent(
            String(p.title || "").replace(/ /g, "_")
          )}`,
        });
      }
    }

    if (ovRes.status === "fulfilled" && ovRes.value.ok && Array.isArray(ovRes.value.data?.results)) {
      for (const it of ovRes.value.data.results) {
        const fullUrl = it.url || it.thumbnail;
        if (!fullUrl || !it.thumbnail || seen.has(fullUrl)) continue;
        seen.add(fullUrl);
        items.push({
          titulo: it.title || term,
          thumb: it.thumbnail,
          url: fullUrl,
          largura: it.width || null,
          altura: it.height || null,
          autor: it.creator || "Desconhecido",
          licenca: it.license ? `${String(it.license).toUpperCase()} ${it.license_version || ""}`.trim() : "CC",
          fonte: `Openverse (${it.source || "acervo"})`,
          pagina_origem: it.foreign_landing_url || fullUrl,
        });
      }
    }

    const sliced = items.slice(0, limite);
    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "Openverse + Wikipedia PT",
        termo: term,
        total: sliced.length,
        escopo: "Apenas imagens publicas de acervos abertos (CC/Wikimedia). Nao busca fotos privadas ou pessoais.",
        fotos: sliced,
      },
    };
  });
}

// 12. Score Tecnico & Cadastral Publico (0-100)
function classifyScore(score) {
  if (score >= 80) return "Alto";
  if (score >= 55) return "Medio";
  return "Atencao";
}

export async function queryScore(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) {
    return {
      ok: false,
      status: 400,
      erro: "Informe um dominio (ex: bb.com.br), CNPJ, IP, CEP ou BIN (6-8d) para calcular o score.",
      cacheStatus: "NONE",
    };
  }

  const detected = detectQueryType(q);
  const tipo = detected.tipo;

  if (!["dominio", "cnpj", "ip", "cep", "bin"].includes(tipo)) {
    return {
      ok: false,
      status: 400,
      erro: "Score tecnico/cadastral aceita dominio, CNPJ, IP, CEP ou BIN (6 digitos). Nao calcula score privado de CPF/Serasa.",
      cacheStatus: "NONE",
    };
  }

  const criterios = [];
  const addCrit = (item, pontos, maximo, status, detalhe) => {
    criterios.push({ item, pontos, maximo, status, detalhe });
  };

  if (tipo === "dominio") {
    const res = await queryDomain(detected.normalized);
    if (!res.ok) return res;
    const d = res.dados;
    const reg = d.registros || {};
    const hasIp = (reg.a || []).length > 0 || (reg.aaaa || []).length > 0;
    addCrit("Resolucao IP (A/AAAA)", hasIp ? 15 : 0, 15, hasIp ? "ok" : "falha", hasIp ? `${(reg.a || []).length} IPv4 / ${(reg.aaaa || []).length} IPv6` : "Sem registro A/AAAA");
    const nsCount = (reg.ns || []).length;
    addCrit("Redundancia NS (>=2)", nsCount >= 2 ? 15 : nsCount === 1 ? 8 : 0, 15, nsCount >= 2 ? "ok" : "alerta", `${nsCount} servidor(es) DNS`);
    const hasMx = (reg.mx || []).length > 0;
    addCrit("Correio MX", hasMx ? 10 : 0, 10, hasMx ? "ok" : "alerta", hasMx ? `${reg.mx.length} entrada(s) MX` : "Sem MX");
    const hasTxt = (reg.txt || []).length > 0;
    addCrit("Registros TXT/SPF", hasTxt ? 10 : 0, 10, hasTxt ? "ok" : "alerta", hasTxt ? `${reg.txt.length} entrada(s) TXT` : "Sem TXT");
    const regActive = Boolean(d.registro_br || d.rdap);
    addCrit("Registro Oficial (RDAP/Registro.br)", regActive ? 15 : 0, 15, regActive ? "ok" : "alerta", d.registro_br?.status || (d.rdap ? "RDAP ativo" : "Nao retornado"));
    const tlsOk = d.tls && Number(d.tls.dias_restantes) > 15;
    addCrit("Certificado SSL/TLS (>15d)", tlsOk ? 20 : d.tls ? 10 : 0, 20, tlsOk ? "ok" : d.tls ? "alerta" : "falha", d.tls ? `${d.tls.emissor} · ${d.tls.dias_restantes} dias` : "Sem resposta TLS 443");
    const httpOk = d.http && d.http.http_status >= 200 && d.http.http_status < 400;
    addCrit("HTTPS Responsivo", httpOk ? 10 : d.http ? 5 : 0, 10, httpOk ? "ok" : "alerta", d.http ? `HTTP ${d.http.http_status}` : "Sem resposta HEAD");
    const hsts = Boolean(d.http?.hsts);
    addCrit("Cabecalho HSTS", hsts ? 5 : 0, 5, hsts ? "ok" : "alerta", hsts ? "Ativo" : "Ausente");

    const score = criterios.reduce((acc, c) => acc + c.pontos, 0);
    return {
      ok: true,
      status: 200,
      cacheStatus: res.cacheStatus,
      dados: {
        alvo: detected.normalized,
        tipo_alvo: "dominio",
        score,
        classificacao: classifyScore(score),
        escopo: "Score tecnico publico (DNS, registro e SSL/TLS). Nao e score de credito.",
        criterios,
        resumo_dados: d,
      },
    };
  }

  if (tipo === "cnpj") {
    const res = await queryCnpj(detected.normalized);
    if (!res.ok) return res;
    const d = res.dados;
    addCrit("Digito Verificador (Mod-11)", 15, 15, "ok", "CNPJ matematicamente valido");
    const ativa = normalizeText(d.situacao).includes("ativa");
    addCrit("Situacao Cadastral", ativa ? 25 : 5, 25, ativa ? "ok" : "falha", d.situacao || "Desconhecida");
    const anos = d.data_inicio ? (Date.now() - Date.parse(d.data_inicio)) / (DAY_MS * 365.25) : 0;
    addCrit("Tempo de Atividade (>=2 anos)", anos >= 2 ? 15 : anos > 0 ? 8 : 0, 15, anos >= 2 ? "ok" : "alerta", d.data_inicio ? `${anos.toFixed(1)} anos` : "Nao informado");
    const capOk = Number(d.capital_social) > 0;
    addCrit("Capital Social Declarado", capOk ? 10 : 0, 10, capOk ? "ok" : "alerta", capOk ? `R$ ${Number(d.capital_social).toLocaleString("pt-BR")}` : "R$ 0 / nao informado");
    const qsaOk = (d.qsa_count || 0) > 0;
    addCrit("Quadro Societario (QSA)", qsaOk ? 15 : 0, 15, qsaOk ? "ok" : "alerta", `${d.qsa_count || 0} socio(s) listado(s)`);
    const cnaeEnd = Boolean(d.cnae_principal?.codigo && d.endereco?.municipio && d.endereco?.uf);
    addCrit("CNAE e Endereco Completos", cnaeEnd ? 15 : 5, 15, cnaeEnd ? "ok" : "alerta", `${d.endereco?.municipio || "-"}/${d.endereco?.uf || "-"}`);
    const contato = (d.telefones || []).length > 0 || Boolean(d.email);
    addCrit("Contato Publico", contato ? 5 : 0, 5, contato ? "ok" : "alerta", contato ? "Telefone/e-mail presente" : "Nao informado");

    const score = criterios.reduce((acc, c) => acc + c.pontos, 0);
    return {
      ok: true,
      status: 200,
      cacheStatus: res.cacheStatus,
      dados: {
        alvo: d.cnpj,
        tipo_alvo: "cnpj",
        score,
        classificacao: classifyScore(score),
        escopo: "Score cadastral publico (Receita Federal aberta). Nao consulta bureau privado nem CPF.",
        criterios,
        resumo_dados: d,
      },
    };
  }

  if (tipo === "ip") {
    const res = await queryIp(detected.normalized);
    if (!res.ok) return res;
    const d = res.dados;
    if (d.escopo === "privado_ou_reservado") {
      addCrit("Sintaxe IP Valida", 30, 30, "ok", `IPv${d.versao}`);
      addCrit("Classificacao RFC Privada", 40, 40, "ok", d.nota);
      addCrit("Exposicao Publica", 0, 30, "alerta", "Rede interna (nao roteavel na internet)");
      const score = criterios.reduce((acc, c) => acc + c.pontos, 0);
      return {
        ok: true,
        status: 200,
        cacheStatus: "NONE",
        dados: {
          alvo: d.ip,
          tipo_alvo: "ip",
          score,
          classificacao: classifyScore(score),
          escopo: "Score tecnico de rede (RFC / ASN / PTR).",
          criterios,
          resumo_dados: d,
        },
      };
    }

    addCrit("Sintaxe IP Valida", 20, 20, "ok", `IPv${d.versao}`);
    addCrit("Escopo Publico", 20, 20, "ok", "Roteavel na internet");
    const hasAsn = Boolean(d.asn || d.organizacao);
    addCrit("ASN / Organizacao", hasAsn ? 25 : 0, 25, hasAsn ? "ok" : "alerta", [d.asn, d.organizacao].filter(Boolean).join(" ") || "Nao identificado");
    const hasGeo = Boolean(d.pais && d.cidade);
    addCrit("Geolocalizacao Publica", hasGeo ? 20 : 10, 20, hasGeo ? "ok" : "alerta", [d.cidade, d.pais].filter(Boolean).join(", "));
    const hasPtr = (d.ptr_reverso || []).length > 0;
    addCrit("DNS Reverso (PTR)", hasPtr ? 15 : 0, 15, hasPtr ? "ok" : "alerta", hasPtr ? d.ptr_reverso.join(", ") : "Sem PTR");

    const score = criterios.reduce((acc, c) => acc + c.pontos, 0);
    return {
      ok: true,
      status: 200,
      cacheStatus: res.cacheStatus,
      dados: {
        alvo: d.ip,
        tipo_alvo: "ip",
        score,
        classificacao: classifyScore(score),
        escopo: "Score tecnico de rede (RFC / ASN / PTR).",
        criterios,
        resumo_dados: d,
      },
    };
  }

  if (tipo === "cep") {
    const res = await queryCep(detected.normalized);
    if (!res.ok) return res;
    const d = res.dados;
    addCrit("Formato 8 Digitos", 20, 20, "ok", d.cep);
    const hasEnd = Boolean(d.logradouro && d.cidade && d.uf);
    addCrit("Logradouro + Cidade/UF", hasEnd ? 50 : 25, 50, hasEnd ? "ok" : "alerta", `${d.logradouro || "-"} · ${d.cidade}/${d.uf}`);
    const hasGeo = Boolean(d.coordenadas);
    addCrit("Geolocalizacao (Lat/Lng)", hasGeo ? 30 : 0, 30, hasGeo ? "ok" : "alerta", hasGeo ? `${d.coordenadas.lat}, ${d.coordenadas.lng}` : "Sem coordenadas");

    const score = criterios.reduce((acc, c) => acc + c.pontos, 0);
    return {
      ok: true,
      status: 200,
      cacheStatus: res.cacheStatus,
      dados: {
        alvo: d.cep,
        tipo_alvo: "cep",
        score,
        classificacao: classifyScore(score),
        escopo: "Score de completude cadastral de endereco.",
        criterios,
        resumo_dados: d,
      },
    };
  }

  const res = await queryBin(detected.normalized);
  if (!res.ok) return res;
  const d = res.dados;
  addCrit("Prefixo BIN (6-8 digitos)", 25, 25, "ok", d.bin);
  const known = d.origem !== "heuristica_bandeira";
  addCrit("Base Catalogada", known ? 40 : 10, 40, known ? "ok" : "alerta", d.origem);
  const fullMeta = Boolean(d.banco && d.bandeira && d.nivel && d.nivel !== "desconhecido");
  addCrit("Metadados Preenchidos", fullMeta ? 35 : 15, 35, fullMeta ? "ok" : "alerta", `${d.banco} · ${d.bandeira} · ${d.nivel}`);
  const score = criterios.reduce((acc, c) => acc + c.pontos, 0);
  return {
    ok: true,
    status: 200,
    cacheStatus: res.cacheStatus,
    dados: {
      alvo: d.bin,
      tipo_alvo: "bin_metadados",
      score,
      classificacao: classifyScore(score),
      escopo: "Mede apenas completude dos metadados publicos da BIN (nao mede live, saldo ou aprovacao).",
      criterios,
      resumo_dados: d,
    },
  };
}

// 13. Dossie Empresarial (Due Diligence CNPJ completo)
export async function queryDossie(rawCnpj) {
  const cnpj = onlyDigits(rawCnpj);
  if (!isValidCnpj(cnpj)) {
    return {
      ok: false,
      status: 400,
      erro: "CNPJ invalido pelo digito verificador (modulo 11).",
      cacheStatus: "NONE",
    };
  }

  return cached(`dossie:${cnpj}`, FIFTEEN_MIN_MS, async () => {
    const cnpjRes = await queryCnpj(cnpj);
    if (!cnpjRes.ok) return cnpjRes;
    const emp = cnpjRes.dados;

    const emailStr = String(emp.email || "").trim().toLowerCase();
    const emailDomain = emailStr.includes("@") ? extractDomain(emailStr.split("@")[1]) : null;
    const corpDomain = emailDomain && !FREE_EMAIL_DOMAINS.has(emailDomain) ? emailDomain : null;

    const [ieList, scoreRes, cepRes, domRes, nicRes] = await Promise.all([
      fetchInscricaoEstadual(cnpj),
      queryScore(cnpj),
      emp.endereco?.cep ? queryCep(emp.endereco.cep) : Promise.resolve(null),
      corpDomain ? queryDomain(corpDomain) : Promise.resolve(null),
      queryRdapBrEntity(cnpj).catch(() => null),
    ]);

    const alertas = [];
    const ativa = normalizeText(emp.situacao).includes("ativa");
    alertas.push({
      nivel: ativa ? "ok" : "critico",
      mensagem: ativa ? "Situacao cadastral ATIVA na Receita Federal." : `Atencao: situacao '${emp.situacao || "desconhecida"}'.`,
    });

    const anos = emp.data_inicio ? (Date.now() - Date.parse(emp.data_inicio)) / (DAY_MS * 365.25) : 0;
    if (anos >= 5) {
      alertas.push({ nivel: "ok", mensagem: `Empresa consolidada (${anos.toFixed(1)} anos de atividade).` });
    } else if (anos >= 1) {
      alertas.push({ nivel: "ok", mensagem: `${anos.toFixed(1)} ano(s) de abertura.` });
    } else if (emp.data_inicio) {
      alertas.push({ nivel: "atencao", mensagem: "Empresa recente (menos de 1 ano de abertura)." });
    }

    if (Number(emp.capital_social) <= 0) {
      alertas.push({ nivel: "atencao", mensagem: "Capital social zerado ou nao informado na base publica." });
    } else {
      alertas.push({ nivel: "ok", mensagem: `Capital social de R$ ${Number(emp.capital_social).toLocaleString("pt-BR")}.` });
    }

    if (ieList.length > 0) {
      const ativas = ieList.filter((i) => i.ativo).length;
      alertas.push({
        nivel: ativas > 0 ? "ok" : "atencao",
        mensagem: `${ieList.length} Inscricao(oes) Estadual(is) localizada(s) (${ativas} ativa(s)).`,
      });
    }

    if (domRes?.ok) {
      const tlsOk = domRes.dados?.tls && Number(domRes.dados.tls.dias_restantes) > 15;
      alertas.push({
        nivel: tlsOk ? "ok" : "atencao",
        mensagem: tlsOk
          ? `Dominio corporativo ${corpDomain} com SSL valido (${domRes.dados.tls.dias_restantes} dias).`
          : `Dominio ${corpDomain} sem TLS valido detectado na porta 443.`,
      });
    } else if (emailDomain) {
      alertas.push({
        nivel: "atencao",
        mensagem: `Contato cadastrado com e-mail gratuito (${emailDomain}).`,
      });
    }

    return {
      ok: true,
      status: 200,
      dados: {
        gerado_em: new Date().toISOString(),
        empresa: emp,
        inscricoes_estaduais: ieList,
        score_cadastral: scoreRes.ok
          ? {
              score: scoreRes.dados.score,
              classificacao: scoreRes.dados.classificacao,
              criterios: scoreRes.dados.criterios,
            }
          : null,
        cep_sede: cepRes?.ok ? cepRes.dados : null,
        auditoria_dominio: domRes?.ok ? domRes.dados : null,
        nic_br: nicRes?.ok ? nicRes.dados : null,
        alertas_empresariais: alertas,
        escopo: "Dossie gerado com fontes publicas oficiais (Receita Federal, CNPJ.ws/IE, NIC.br RDAP, CEP, DNS/TLS). Nao consulta bureau privado de credito ou CPF.",
      },
    };
  });
}

// 13B. Inteligencia de E-mail Corporativo e Busca Empresa por Nome -> CNPJ
export async function queryEmailCorporate(rawEmail) {
  const email = String(rawEmail || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, status: 400, erro: "Informe um endereco de e-mail valido (ex: contato@empresa.com.br).", cacheStatus: "NONE" };
  }
  const [usuario, dominio] = email.split("@");
  const provedorGratuito = FREE_EMAIL_DOMAINS.has(dominio);

  const [domRes, baseRes] = await Promise.all([
    queryDomain(dominio),
    Promise.resolve(searchCustomBase({ q: email, limite: 10 })),
  ]);

  const domDados = domRes?.ok ? domRes.dados : null;
  const regs = domDados?.registros || {};
  const txtJoined = Array.isArray(regs.txt) ? regs.txt.join(" ") : "";
  const dmarcJoined = Array.isArray(regs.dmarc) ? regs.dmarc.join(" ") : "";

  const titularCnpj = domDados?.rdap_br?.titular_cnpj || null;
  let empresaTitular = null;
  let ieList = [];
  if (titularCnpj && isValidCnpj(titularCnpj)) {
    const [cnpjRes, ieRes] = await Promise.all([
      queryCnpj(titularCnpj),
      fetchInscricaoEstadual(titularCnpj),
    ]);
    if (cnpjRes?.ok) empresaTitular = cnpjRes.dados;
    ieList = Array.isArray(ieRes) ? ieRes : [];
  }

  return {
    ok: true,
    status: 200,
    cacheStatus: domRes?.cacheStatus || "NONE",
    dados: {
      fonte: "Node DNS + NIC.br RDAP + Receita Federal",
      email,
      usuario,
      dominio,
      corporativo: !provedorGratuito,
      provedor_gratuito: provedorGratuito,
      seguranca_email: {
        tem_mx: (regs.mx || []).length > 0,
        tem_spf: /v=spf1/i.test(txtJoined),
        tem_dmarc: /v=dmarc1/i.test(dmarcJoined) || /v=dmarc1/i.test(txtJoined),
        tls_valido: Boolean(domDados?.tls && Number(domDados.tls.dias_restantes) > 0),
      },
      dominio_dados: domDados,
      empresa_titular: empresaTitular,
      inscricoes_estaduais: ieList,
      base_propria: baseRes.itens,
    },
  };
}

export async function searchCompanyByName(rawName, { uf = "", cnae = "" } = {}) {
  const termo = String(rawName || "").trim();
  const ufFiltro = String(uf || "").trim().toUpperCase();
  const cnaeFiltro = onlyDigits(cnae);
  if (termo.length < 2) {
    return { ok: false, status: 400, erro: "Informe ao menos 2 caracteres com o nome ou marca da empresa.", cacheStatus: "NONE" };
  }

  return cached(`empnome:${normalizeText(termo)}:${ufFiltro}:${cnaeFiltro}`, TEN_MIN_MS, async () => {
    const fullSlug = normalizeText(termo).replace(/[^a-z0-9]/g, "");
    const words = normalizeText(termo).split(/\s+/).map((w) => w.replace(/[^a-z0-9]/g, "")).filter(Boolean);
    const domainCandidates = [];
    if (fullSlug.length >= 3) domainCandidates.push(`${fullSlug}.com.br`);
    if (words[0] && words[0].length >= 4 && words[0] !== fullSlug) domainCandidates.push(`${words[0]}.com.br`);

    const [baseRes, cvmRes, pixRes, banksRes, ...rdapResults] = await Promise.all([
      Promise.resolve(searchCustomBase({ q: termo, limite: 20 })),
      queryCvmCorretoras(termo),
      queryPixParticipants(termo),
      searchBanks(termo),
      ...domainCandidates.map((dom) => queryRdapBrDomain(dom)),
    ]);

    const rdapValid = rdapResults.filter(Boolean);
    const candidatosMap = new Map();
    const termoNorm = normalizeText(termo);
    const addCand = (cnpjRaw, razao, fonte, extra = {}) => {
      const cnpj = onlyDigits(cnpjRaw);
      if (!isValidCnpj(cnpj)) return;
      const nomeNorm = normalizeText(razao || "");
      let score = 50;
      if (fonte.includes("RDAP")) score += 25;
      if (fonte.includes("Base")) score += 20;
      if (nomeNorm === termoNorm || nomeNorm.startsWith(termoNorm)) score += 20;
      else if (nomeNorm.includes(termoNorm)) score += 10;
      if (ufFiltro && extra.uf && String(extra.uf).toUpperCase() === ufFiltro) score += 15;
      if (cnaeFiltro && extra.cnae && onlyDigits(extra.cnae).includes(cnaeFiltro)) score += 15;

      const prev = candidatosMap.get(cnpj);
      if (!prev || score > prev.score_relevancia) {
        candidatosMap.set(cnpj, {
          cnpj,
          razao_social: razao || "",
          fonte,
          score_relevancia: Math.min(100, score),
          ...extra,
        });
      }
    };

    for (const rd of rdapValid) {
      if (rd.titular_cnpj) {
        addCand(rd.titular_cnpj, rd.titular_razao_social, "RDAP Registro.br", { dominio: rd.dominio });
      }
    }
    for (const it of baseRes.itens || []) {
      if (it.cnpj) {
        addCand(it.cnpj, it.razao_social || it.nome, it.origem === "referencia" ? "Base Referencia BR" : "Base Propria", {
          dominio: it.dominio || null,
          uf: it.uf || null,
        });
      }
    }
    for (const cv of cvmRes.ok ? cvmRes.dados.itens : []) {
      if (cv.cnpj) addCand(cv.cnpj, cv.nome_social || cv.nome_comercial, "CVM", { uf: cv.uf || null });
    }

    let candidatos = [...candidatosMap.values()].sort((a, b) => b.score_relevancia - a.score_relevancia);
    if (ufFiltro) {
      const porUf = candidatos.filter((c) => !c.uf || String(c.uf).toUpperCase() === ufFiltro);
      if (porUf.length > 0) candidatos = porUf;
    }

    const topCnpj = candidatos[0]?.cnpj || null;
    let empresaDestaque = null;
    let ieList = [];
    if (topCnpj) {
      const [cRes, ieRes] = await Promise.all([
        queryCnpj(topCnpj),
        fetchInscricaoEstadual(topCnpj),
      ]);
      if (cRes?.ok) {
        const matchUf = !ufFiltro || String(cRes.dados.uf || "").toUpperCase() === ufFiltro;
        const matchCnae = !cnaeFiltro || onlyDigits(cRes.dados.cnae_fiscal || "").includes(cnaeFiltro);
        if (matchUf && matchCnae) empresaDestaque = cRes.dados;
        else empresaDestaque = { ...cRes.dados, alerta_filtro: `Empresa destaque diverge do filtro (UF=${ufFiltro || "*"}, CNAE=${cnaeFiltro || "*"})` };
      }
      ieList = Array.isArray(ieRes) ? ieRes : [];
    }

    return {
      ok: true,
      status: 200,
      dados: {
        fonte: "RDAP Registro.br + Receita Federal + Base Propria + CVM + BCB PIX",
        termo,
        filtros: { uf: ufFiltro || null, cnae: cnaeFiltro || null },
        cnpj_descoberto: topCnpj,
        empresa_destaque: empresaDestaque,
        inscricoes_estaduais: ieList,
        dominios_rdap: rdapValid,
        candidatos_cnpj: candidatos,
        base_propria: baseRes.itens,
        participantes_pix: pixRes.ok ? pixRes.dados.itens : [],
        corretoras_cvm: cvmRes.ok ? cvmRes.dados.itens : [],
        bancos: banksRes.ok ? banksRes.dados.bancos : [],
      },
    };
  });
}

// 14. Consulta em lote (ate 50 itens, concorrencia 3)
export async function runBatchQuery({ tipo = "cnpj", itens = [] } = {}) {
  const allowed = ["cnpj", "cep", "dominio", "banco", "email", "empresa"];
  const targetType = String(tipo || "").trim().toLowerCase();
  if (!allowed.includes(targetType)) {
    return {
      ok: false,
      status: 400,
      erro: `Tipo de lote invalido. Use um de: ${allowed.join(", ")}.`,
      cacheStatus: "NONE",
    };
  }

  const rawList = Array.isArray(itens)
    ? itens
    : String(itens || "")
        .split(/\r?\n|,|;/)
        .map((x) => x.trim());

  const unique = [...new Set(rawList.map((x) => String(x || "").trim()).filter(Boolean))].slice(0, 50);
  if (unique.length === 0) {
    return {
      ok: false,
      status: 400,
      erro: "Informe de 1 a 50 itens para consulta em lote.",
      cacheStatus: "NONE",
    };
  }

  const resultados = new Array(unique.length);
  let cursor = 0;

  async function worker() {
    while (cursor < unique.length) {
      const idx = cursor;
      cursor += 1;
      const entrada = unique[idx];
      let res;
      if (targetType === "cnpj") res = await queryCnpj(entrada);
      else if (targetType === "cep") res = await queryCep(entrada);
      else if (targetType === "dominio") res = await queryDomain(entrada);
      else if (targetType === "email") res = await queryEmailCorporate(entrada);
      else if (targetType === "empresa") res = await searchCompanyByName(entrada);
      else {
        const clean = onlyDigits(entrada);
        res = /^\d{1,4}$/.test(entrada) && clean === entrada
          ? await queryBankByCode(entrada)
          : await searchBanks(entrada);
      }

      let resumo = "";
      if (res.ok && res.dados) {
        if (targetType === "cnpj") resumo = `${res.dados.razao_social} (${res.dados.situacao})`;
        else if (targetType === "cep") resumo = `${res.dados.logradouro}, ${res.dados.cidade}/${res.dados.uf}`;
        else if (targetType === "dominio") resumo = `${res.dados.rdap_br?.titular_cnpj || (res.dados.registros?.a || []).join(", ") || "ok"} · TLS ${res.dados.tls ? "OK" : "-"}`;
        else if (targetType === "email") resumo = res.dados.empresa_titular ? `${res.dados.empresa_titular.razao_social} (${res.dados.empresa_titular.cnpj})` : `${res.dados.dominio} (MX ${res.dados.seguranca_email?.tem_mx ? "OK" : "-"})`;
        else if (targetType === "empresa") resumo = res.dados.empresa_destaque ? `${res.dados.empresa_destaque.razao_social} (${res.dados.cnpj_descoberto})` : `${res.dados.candidatos_cnpj?.length || 0} candidato(s)`;
        else resumo = res.dados.nome || `${res.dados.total_encontrado || 0} banco(s)`;
      }

      resultados[idx] = {
        entrada,
        ok: Boolean(res.ok),
        status: res.status || 400,
        resumo: res.ok ? resumo : res.erro,
        dados: res.ok ? res.dados : null,
        erro: res.ok ? null : res.erro,
      };
    }
  }

  await Promise.all([worker(), worker(), worker()]);
  const sucessos = resultados.filter((r) => r.ok).length;

  return {
    ok: true,
    status: 200,
    cacheStatus: "NONE",
    dados: {
      tipo: targetType,
      total: resultados.length,
      sucessos,
      falhas: resultados.length - sucessos,
      resultados,
    },
  };
}

// 15. Saude das fontes externas
export async function checkProvidersHealth() {
  return cached("fontes:health", 60_000, async () => {
    const probes = [
      { nome: "Banco Central SGS (SELIC/IPCA/PTAX)", categoria: "Oficial BCB", url: "https://api.bcb.gov.br/dados/serie/bcdata.sgs.432/dados/ultimos/1?formato=json" },
      { nome: "NIC.br Registro.br RDAP (Dominios/CNPJ)", categoria: "Registro Oficial BR", url: "https://rdap.registro.br/domain/bb.com.br" },
      { nome: "BrasilAPI (CNPJ/CEP/Bancos/PIX/CVM/FIPE)", categoria: "Dados BR", url: "https://brasilapi.com.br/api/pix/v1/participants" },
      { nome: "ViaCEP", categoria: "Enderecos", url: "https://viacep.com.br/ws/01001000/json/" },
      { nome: "MinhaReceita", categoria: "CNPJ Fallback", url: "https://minhareceita.org/00000000000191" },
      { nome: "CNPJ.ws (Receita + IE)", categoria: "CNPJ & SINTEGRA", url: "https://publica.cnpj.ws/cnpj/00000000000191" },
      { nome: "AwesomeAPI", categoria: "Cambio & CEP", url: "https://economia.awesomeapi.com.br/json/last/USD-BRL" },
      { nome: "HandyAPI BIN", categoria: "BIN Global", url: "https://data.handyapi.com/bin/516292" },
    ];

    const results = await Promise.all(
      probes.map(async (p) => {
        const res = await fetchJson(p.url, 4500);
        return {
          nome: p.nome,
          categoria: p.categoria,
          status: res.ok ? "online" : res.status === 429 ? "limite_temporario" : "instavel",
          http: res.status,
          latencia_ms: res.latencyMs,
        };
      })
    );

    return {
      ok: true,
      status: 200,
      dados: {
        verificado_em: new Date().toISOString(),
        fontes: results,
      },
    };
  });
}

// 16. Central de Atualizacoes e Sincronizacao de Bases Oficiais
const NOVIDADES_PLATAFORMA = [
  { versao: "4.0.0", titulo: "SMART CONSULTAS BR — Central Empresarial 360°", itens: ["Visual Smart Azul modular com 30 blocos de consulta", "Motor Puxar Tudo 360° + Descoberta Nome/Dominio/Email -> CNPJ via NIC.br RDAP", "BCB PIX SPI (880+ participantes), Corretoras CVM e Modelos FIPE", "Base Propria CSV/JSON persistente, Casos de Investigacao e Historico", "4 Conectores plugaveis BYO-API (DataJud CNJ, CGU CEIS/CNEP, Veicular REST, KYC REST)"] },
  { versao: "3.0.0", titulo: "Painel Empresarial + BCB SGS + Ferramentas Fiscais", itens: ["Dossie Due Diligence CNPJ", "Validador NF-e 44d, Boleto FEBRABAN e Gerador PIX EMV", "Series oficiais Banco Central (SELIC, IPCA, IGP-M, PTAX)"] },
];

export function getSyncStatus() {
  let saved = null;
  try {
    if (fs.existsSync(SYNC_PATH)) {
      saved = JSON.parse(fs.readFileSync(SYNC_PATH, "utf8"));
    }
  } catch {
    saved = null;
  }

  const guias = listRecords({}).length;
  const bins = listBins({}).length;
  const baseProp = searchCustomBase({ limite: 1 }).total_base;

  return {
    ok: true,
    status: 200,
    cacheStatus: "LOCAL",
    dados: {
      versao_atual: "4.0.0",
      ultima_sincronizacao: saved?.ultima_sincronizacao || null,
      totais: saved?.totais || {
        bancos: null,
        pix_participantes: null,
        cvm_corretoras: null,
        taxas: null,
        indicadores_bcb: null,
        moedas: null,
        guias_estudo: guias,
        bins_catalogo: bins,
        base_propria: baseProp,
      },
      fontes_online: saved?.fontes_online ?? null,
      resumo_indicadores: saved?.resumo_indicadores || null,
      novidades: NOVIDADES_PLATAFORMA,
    },
  };
}

export async function syncOfficialBases() {
  const [banksRes, taxasRes, bcbRes, cambioRes, pixRes, cvmRes, healthRes] = await Promise.all([
    getAllBanks(),
    queryTaxas(),
    queryBcbSeries(),
    queryCambio(),
    queryPixParticipants(),
    queryCvmCorretoras(),
    checkProvidersHealth(),
  ]);

  const guias = listRecords({}).length;
  const bins = listBins({}).length;
  const baseProp = searchCustomBase({ limite: 1 }).total_base;
  const fontes = healthRes.ok ? healthRes.dados.fontes : [];
  const onlineCount = fontes.filter((f) => f.status === "online").length;

  const state = {
    ultima_sincronizacao: new Date().toISOString(),
    versao: "4.0.0",
    versao_atual: "4.0.0",
    totais: {
      bancos: banksRes.ok ? banksRes.dados.length : 0,
      pix_participantes: pixRes.ok ? pixRes.dados.total_geral : 0,
      cvm_corretoras: cvmRes.ok ? cvmRes.dados.total_geral : 0,
      taxas: taxasRes.ok ? taxasRes.dados.taxas.length : 0,
      indicadores_bcb: bcbRes.ok ? bcbRes.dados.indicadores.length : 0,
      moedas: cambioRes.ok ? cambioRes.dados.moedas.length : 0,
      guias_estudo: guias,
      bins_catalogo: bins,
      base_propria: baseProp,
    },
    fontes_online: `${onlineCount}/${fontes.length}`,
    resumo_indicadores: bcbRes.ok
      ? bcbRes.dados.indicadores.map((i) => ({
          codigo: i.codigo,
          valor: i.valor_atual,
          unidade: i.unidade,
          data: i.data_referencia,
        }))
      : [],
  };

  try {
    const tmp = `${SYNC_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, SYNC_PATH);
  } catch {
    // non-fatal if filesystem is read-only
  }

  return {
    ok: true,
    status: 200,
    cacheStatus: "NONE",
    dados: {
      ...state,
      novidades: NOVIDADES_PLATAFORMA,
    },
  };
}

// 17. Puxar Tudo 360° (deteccao automatica + cruzamento multi-fonte)
export async function queryEverything360(rawQuery) {
  const q = String(rawQuery || "").trim();
  if (!q) {
    return { ok: false, status: 400, erro: "Informe o termo ou documento em ?q= para puxar tudo 360°.", cacheStatus: "NONE" };
  }

  const digits = onlyDigits(q);
  const baseProp = searchCustomBase({ q, limite: 10 }).itens;
  const fontesAcionadas = ["Base Propria"];
  let tipoDetectado = "empresa_nome";
  let fichaPrincipal = null;
  const dadosCruzados = {};

  if (q.startsWith("000201")) {
    tipoDetectado = "pix_decode";
    fontesAcionadas.push("Decodificador PIX EMV CRC16");
    const pix = decodePixPayload(q);
    if (!pix.ok) return { ...pix, cacheStatus: "NONE" };
    fichaPrincipal = pix.dados;
  } else if (digits.length === 44 && /^[\d.\-\s/]+$/.test(q)) {
    tipoDetectado = "nfe";
    fontesAcionadas.push("Validador NF-e Mod-11", "Receita Federal");
    const nfe = decodeNfeKey(digits);
    if (!nfe.ok) return { ...nfe, cacheStatus: "NONE" };
    fichaPrincipal = nfe.dados;
    if (isValidCnpj(nfe.dados.cnpj_emitente)) {
      const dos = await queryDossie(nfe.dados.cnpj_emitente);
      if (dos.ok) dadosCruzados.dossie_emitente = dos.dados;
    }
  } else if (digits.length === 47 && /^[\d.\-\s/]+$/.test(q)) {
    tipoDetectado = "boleto";
    fontesAcionadas.push("FEBRABAN Mod-10/11", "COMPE Bancos");
    const bol = decodeBoleto(digits);
    if (!bol.ok) return { ...bol, cacheStatus: "NONE" };
    fichaPrincipal = bol.dados;
    const bank = await queryBankByCode(bol.dados.banco_codigo).catch(() => null);
    if (bank?.ok) {
      fichaPrincipal.banco_nome = bank.dados.nome;
      fichaPrincipal.banco_completo = bank.dados.nome_completo;
    }
  } else if (/^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/.test(q) || (digits.length === 20 && /^[\d.\-]+$/.test(q))) {
    tipoDetectado = "processo_cnj";
    fontesAcionadas.push("CNJ NPU Mod-97", "Conector DataJud CNJ");
    const con = await queryConnector("datajud_cnj", { valor: q });
    if (!con.ok) return { ...con, cacheStatus: "NONE" };
    fichaPrincipal = con.dados;
  } else if (digits.length === 14 && /^[\d.\-/]+$/.test(q) && isValidCnpj(digits)) {
    tipoDetectado = "cnpj";
    fontesAcionadas.push("Receita Federal 3 fontes", "CNPJ.ws IE", "NIC.br RDAP", "CEP/DNS", "PIX SPI", "CVM");
    const dosRes = await queryDossie(digits);
    if (!dosRes.ok) return dosRes;
    fichaPrincipal = dosRes.dados;
    const [pixRes, cvmRes] = await Promise.all([
      queryPixParticipants(digits),
      queryCvmCorretoras(digits),
    ]);
    dadosCruzados.participantes_pix = pixRes.ok ? pixRes.dados.itens : [];
    dadosCruzados.corretoras_cvm = cvmRes.ok ? cvmRes.dados.itens : [];
  } else if (digits.length === 11 && /^[\d.\-]+$/.test(q)) {
    tipoDetectado = "cpf";
    fontesAcionadas.push("Validador CPF Mod-11 & Regiao Fiscal");
    const cpf = validateCpf(q);
    fichaPrincipal = cpf.dados;
  } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q)) {
    tipoDetectado = "email";
    fontesAcionadas.push("Node DNS/MX/SPF/DMARC/TLS", "NIC.br RDAP", "Receita Federal");
    const em = await queryEmailCorporate(q);
    fichaPrincipal = em.dados;
  } else if (/^[A-Za-z]{3}-?[0-9][A-Za-z0-9][0-9]{2}$/.test(q)) {
    tipoDetectado = "placa";
    fontesAcionadas.push("DENATRAN Sintaxe/Mercosul", "Conector Veicular");
    const pl = await queryConnector("veicular_custom", { valor: q });
    if (!pl.ok) return { ...pl, cacheStatus: "NONE" };
    fichaPrincipal = pl.dados;
  } else if (digits.length === 8 && /^[\d\-]+$/.test(q)) {
    tipoDetectado = "cep";
    fontesAcionadas.push("BrasilAPI CEP", "ViaCEP", "AwesomeAPI CEP");
    const [cepRes, scRes] = await Promise.all([queryCep(digits), queryScore(digits)]);
    if (!cepRes.ok) return cepRes;
    fichaPrincipal = cepRes.dados;
    if (scRes.ok) dadosCruzados.score = scRes.dados;
  } else if (net.isIP(q) !== 0) {
    tipoDetectado = "ip";
    fontesAcionadas.push("ipwho.is", "NIC.br RDAP IP", "DNS PTR");
    const [ipRes, scRes] = await Promise.all([queryIp(q), queryScore(q)]);
    if (!ipRes.ok) return ipRes;
    fichaPrincipal = ipRes.dados;
    if (scRes.ok) dadosCruzados.score = scRes.dados;
  } else if (extractDomain(q) && (q.includes(".") || q.includes("://"))) {
    tipoDetectado = "dominio";
    const dom = extractDomain(q);
    fontesAcionadas.push("Node DNS", "TLS X.509", "NIC.br RDAP");
    const [domRes, scRes] = await Promise.all([queryDomain(dom), queryScore(dom)]);
    if (!domRes.ok) return domRes;
    fichaPrincipal = domRes.dados;
    if (scRes.ok) dadosCruzados.score = scRes.dados;
    if (domRes.dados.rdap_br?.titular_cnpj && isValidCnpj(domRes.dados.rdap_br.titular_cnpj)) {
      fontesAcionadas.push("Dossie CNPJ Titular");
      const dosRes = await queryDossie(domRes.dados.rdap_br.titular_cnpj);
      if (dosRes.ok) dadosCruzados.dossie_titular = dosRes.dados;
    }
  } else if (digits.length >= 6 && digits.length <= 8 && /^\d+$/.test(q)) {
    tipoDetectado = "bin";
    fontesAcionadas.push("Catalogo BIN BR", "HandyAPI Publico");
    const binRes = await queryBin(digits);
    if (!binRes.ok) return binRes;
    fichaPrincipal = binRes.dados;
  } else {
    tipoDetectado = "empresa_nome";
    fontesAcionadas.push("RDAP Registro.br", "Receita Federal", "CVM", "PIX SPI", "NCM");
    const [empRes, ncmRes] = await Promise.all([
      searchCompanyByName(q),
      queryNcm(q),
    ]);
    if (!empRes.ok) return empRes;
    fichaPrincipal = empRes.dados;
    if (ncmRes.ok) dadosCruzados.ncm = ncmRes.dados.itens.slice(0, 6);
  }

  return {
    ok: true,
    status: 200,
    cacheStatus: "MISS",
    dados: {
      tipo_detectado: tipoDetectado,
      alvo: q,
      gerado_em: new Date().toISOString(),
      fontes_acionadas: fontesAcionadas,
      ficha_principal: fichaPrincipal,
      dados_cruzados: dadosCruzados,
      base_propria: baseProp,
    },
  };
}

// 17. Busca universal v3.0
export async function universalSearch(rawQuery, forcedType = "auto") {
  const query = String(rawQuery || "").trim();
  if (!query) {
    return {
      ok: false,
      status: 400,
      tipo: "vazio",
      cacheStatus: "NONE",
      erro: "Informe o parametro ?q= com o que deseja consultar.",
    };
  }

  const resolved =
    forcedType && forcedType !== "auto"
      ? { tipo: forcedType, normalized: query }
      : detectQueryType(query);

  const tipo = resolved.tipo;

  switch (tipo) {
    case "cep":
      return { tipo, ...(await queryCep(resolved.normalized)) };
    case "cnpj":
      return { tipo, ...(await queryCnpj(resolved.normalized)) };
    case "bin":
      return { tipo, ...(await queryBin(resolved.normalized)) };
    case "banco": {
      if (/^\d+$/.test(onlyDigits(resolved.normalized)) && onlyDigits(resolved.normalized).length <= 4) {
        return { tipo, ...(await queryBankByCode(resolved.normalized)) };
      }
      return { tipo, ...(await searchBanks(resolved.normalized)) };
    }
    case "dominio":
      return { tipo, ...(await queryDomain(resolved.normalized)) };
    case "ip":
      return { tipo, ...(await queryIp(resolved.normalized)) };
    case "ddd":
      return { tipo, ...(await queryDdd(resolved.normalized)) };
    case "feriados":
      return { tipo, ...(await queryFeriados(resolved.normalized)) };
    case "taxas":
      return { tipo, ...(await queryTaxas()) };
    case "cambio":
      return { tipo, ...(await queryCambio()) };
    case "uf":
      return { tipo, ...(await queryUf(resolved.normalized)) };
    case "fipe":
      return { tipo, ...(await queryFipePreco(resolved.normalized)) };
    case "ncm":
      return { tipo, ...(await queryNcm(resolved.normalized)) };
    case "wiki":
      return { tipo, ...(await queryWiki(resolved.normalized)) };
    case "fotos":
      return { tipo, ...(await queryFotos(resolved.normalized)) };
    case "score":
      return { tipo, ...(await queryScore(resolved.normalized)) };
    case "local": {
      const registros = listRecords({ q: query });
      return {
        ok: true,
        status: 200,
        tipo: "local",
        cacheStatus: "LOCAL",
        dados: {
          fonte: "Base de Estudos (data/registros.json)",
          total: registros.length,
          registros,
        },
      };
    }
    case "geral":
    default: {
      const [localRes, banksRes, binsRes, ncmRes, wikiRes] = await Promise.allSettled([
        Promise.resolve(listRecords({ q: query })),
        searchBanks(query),
        Promise.resolve(listBins({ q: query })),
        queryNcm(query),
        queryWiki(query),
      ]);

      const localItems = localRes.status === "fulfilled" ? localRes.value : [];
      const bankItems =
        banksRes.status === "fulfilled" && banksRes.value.ok
          ? banksRes.value.dados.bancos
          : [];
      const binItems = binsRes.status === "fulfilled" ? binsRes.value : [];
      const ncmItems =
        ncmRes.status === "fulfilled" && ncmRes.value.ok
          ? ncmRes.value.dados.itens.slice(0, 8)
          : [];
      const wikiData =
        wikiRes.status === "fulfilled" && wikiRes.value.ok
          ? wikiRes.value.dados
          : { total_resultados: 0, destaque: null, resultados: [] };

      return {
        ok: true,
        status: 200,
        tipo: "geral",
        cacheStatus: wikiRes.status === "fulfilled" ? wikiRes.value.cacheStatus || "MISS" : "NONE",
        dados: {
          resumo: {
            local_encontrados: localItems.length,
            bancos_encontrados: bankItems.length,
            bins_encontrados: binItems.length,
            ncm_encontrados: ncmItems.length,
            wikipedia_encontrados: wikiData.total_resultados || 0,
          },
          local: localItems,
          bancos: bankItems,
          bins: binItems,
          ncm: ncmItems,
          wikipedia: wikiData,
        },
      };
    }
  }
}
