// Ferramentas empresariais, fiscais, juridicas e veiculares: CPF, NF-e (44d), Boleto (47d), PIX EMV, CNJ (20d) e Placa.
import { onlyDigits } from "./validators.js";

const CPF_REGIOES = {
  "1": "1a Regiao (DF, GO, MS, MT, TO)",
  "2": "2a Regiao (AC, AM, AP, PA, RO, RR)",
  "3": "3a Regiao (CE, MA, PI)",
  "4": "4a Regiao (AL, PB, PE, RN)",
  "5": "5a Regiao (BA, SE)",
  "6": "6a Regiao (MG)",
  "7": "7a Regiao (ES, RJ)",
  "8": "8a Regiao (SP)",
  "9": "9a Regiao (PR, SC)",
  "0": "10a Regiao (RS)",
};

const TJ_UFS = {
  "01": "AC", "02": "AL", "03": "AP", "04": "AM", "05": "BA", "06": "CE",
  "07": "DF", "08": "ES", "09": "GO", "10": "MA", "11": "MT", "12": "MS",
  "13": "MG", "14": "PA", "15": "PB", "16": "PR", "17": "PE", "18": "PI",
  "19": "RJ", "20": "RN", "21": "RS", "22": "RO", "23": "RR", "24": "SC",
  "25": "SE", "26": "SP", "27": "TO",
};

const RAMOS_JUSTICA = {
  "1": "Supremo Tribunal Federal",
  "2": "Conselho Nacional de Justica",
  "3": "Superior Tribunal de Justica",
  "4": "Justica Federal",
  "5": "Justica do Trabalho",
  "6": "Justica Eleitoral",
  "7": "Justica Militar da Uniao",
  "8": "Justica dos Estados e do DF",
  "9": "Justica Militar Estadual",
};

const IBGE_UF = {
  "11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO",
  "21": "MA", "22": "PI", "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA",
  "31": "MG", "32": "ES", "33": "RJ", "35": "SP",
  "41": "PR", "42": "SC", "43": "RS",
  "50": "MS", "51": "MT", "52": "GO", "53": "DF",
};

const DOC_MODELOS = {
  "55": "NF-e (Nota Fiscal Eletronica)",
  "65": "NFC-e (Nota Fiscal de Consumidor)",
  "57": "CT-e (Conhecimento de Transporte)",
  "58": "MDF-e (Manifesto Eletronico)",
};

const TP_EMISSAO = {
  "1": "Normal",
  "2": "Contingencia FS-IA",
  "4": "Contingencia DPEC / EPEC",
  "5": "Contingencia FS-DA",
  "6": "Contingencia SVC-AN",
  "7": "Contingencia SVC-RS",
  "9": "Contingencia off-line NFC-e",
};

function cleanAscii(str, maxLen) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .trim()
    .slice(0, maxLen);
}

const CPF_REGIOES_UFS = {
  "1": ["DF", "GO", "MS", "MT", "TO"],
  "2": ["AC", "AM", "AP", "PA", "RO", "RR"],
  "3": ["CE", "MA", "PI"],
  "4": ["AL", "PB", "PE", "RN"],
  "5": ["BA", "SE"],
  "6": ["MG"],
  "7": ["ES", "RJ"],
  "8": ["SP"],
  "9": ["PR", "SC"],
  "0": ["RS"],
};

export function validateCpf(raw) {
  const digits = onlyDigits(raw);
  if (digits.length !== 11) {
    return {
      ok: false,
      status: 400,
      erro: "CPF deve conter exatamente 11 digitos.",
    };
  }

  const sequenciaRepetida = /^(\d)\1{10}$/.test(digits);
  let valido = true;
  if (sequenciaRepetida) {
    valido = false;
  } else {
    const calc = (len) => {
      let sum = 0;
      for (let i = 0; i < len; i += 1) {
        sum += Number(digits[i]) * (len + 1 - i);
      }
      const rem = (sum * 10) % 11;
      return rem === 10 ? 0 : rem;
    };
    if (calc(9) !== Number(digits[9]) || calc(10) !== Number(digits[10])) {
      valido = false;
    }
  }

  const formatado = `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
  const regiaoCodigo = digits[8];
  const regiaoFiscal = CPF_REGIOES[regiaoCodigo] || "Desconhecida";
  const ufsRegiao = CPF_REGIOES_UFS[regiaoCodigo] || [];
  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "cpf",
      valido,
      formatado,
      regiao_numero: regiaoCodigo === "0" ? 10 : Number(regiaoCodigo),
      regiao_fiscal: regiaoFiscal,
      ufs_regiao: ufsRegiao,
      digitos_verificadores: {
        d1: Number(digits[9]),
        d2: Number(digits[10]),
      },
      sequencia_repetida: sequenciaRepetida,
      aviso: "Validacao matematica de digito verificador e regiao fiscal de emissao apenas (nao consulta dados pessoais).",
    },
  };
}

export function decodeNfeKey(rawKey) {
  const key = onlyDigits(rawKey);
  if (key.length !== 44) {
    return {
      ok: false,
      status: 400,
      erro: `Chave NF-e/CT-e deve ter exatamente 44 digitos (recebido: ${key.length}).`,
    };
  }

  const ufCod = key.slice(0, 2);
  const aamm = key.slice(2, 6);
  const cnpj = key.slice(6, 20);
  const mod = key.slice(20, 22);
  const serie = Number(key.slice(22, 25));
  const numero = Number(key.slice(25, 34));
  const tpEmis = key[34];
  const codigoNumerico = key.slice(35, 43);
  const dvInformado = Number(key[43]);

  let sum = 0;
  let weight = 2;
  for (let i = 42; i >= 0; i -= 1) {
    sum += Number(key[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  const dvCalculado = rem < 2 ? 0 : 11 - rem;
  const valido = dvInformado === dvCalculado && Boolean(IBGE_UF[ufCod]);

  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "nfe",
      valido,
      chave: key,
      uf_codigo: ufCod,
      uf: IBGE_UF[ufCod] || "Desconhecida",
      ano_mes: `20${aamm.slice(0, 2)}-${aamm.slice(2, 4)}`,
      cnpj_emitente: cnpj,
      modelo_codigo: mod,
      modelo: DOC_MODELOS[mod] || `Modelo ${mod}`,
      serie,
      numero,
      tipo_emissao: TP_EMISSAO[tpEmis] || `Tipo ${tpEmis}`,
      codigo_numerico: codigoNumerico,
      dv_informado: dvInformado,
      dv_calculado: dvCalculado,
    },
  };
}

function febrabanMod10(digits) {
  let sum = 0;
  let weight = 2;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let prod = Number(digits[i]) * weight;
    if (prod > 9) prod = Math.floor(prod / 10) + (prod % 10);
    sum += prod;
    weight = weight === 2 ? 1 : 2;
  }
  const rem = sum % 10;
  return (10 - rem) % 10;
}

function febrabanMod11Barcode(digits43) {
  let sum = 0;
  let weight = 2;
  for (let i = digits43.length - 1; i >= 0; i -= 1) {
    sum += Number(digits43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const rem = sum % 11;
  let dv = 11 - rem;
  if (dv === 0 || dv === 10 || dv === 11) dv = 1;
  return dv;
}

export function decodeBoleto(rawLine) {
  const line = onlyDigits(rawLine);
  if (line.length !== 47) {
    return {
      ok: false,
      status: 400,
      erro: `Linha digitavel de boleto bancario deve ter 47 digitos (recebido: ${line.length}).`,
    };
  }

  const dv1Ok = febrabanMod10(line.slice(0, 9)) === Number(line[9]);
  const dv2Ok = febrabanMod10(line.slice(10, 20)) === Number(line[20]);
  const dv3Ok = febrabanMod10(line.slice(21, 31)) === Number(line[31]);

  const barcode =
    line.slice(0, 4) +
    line[32] +
    line.slice(33, 47) +
    line.slice(4, 9) +
    line.slice(10, 20) +
    line.slice(21, 31);

  const dvGeralInformado = Number(line[32]);
  const dvGeralCalculado = febrabanMod11Barcode(barcode.slice(0, 4) + barcode.slice(5));
  const dvGeralOk = dvGeralInformado === dvGeralCalculado;

  const fator = Number(line.slice(33, 37));
  let vencimento = "Sem vencimento";
  if (fator > 0) {
    const ms =
      fator >= 1000
        ? Date.UTC(2025, 1, 22) + (fator - 1000) * 86_400_000
        : Date.UTC(1997, 9, 7) + fator * 86_400_000;
    vencimento = new Date(ms).toISOString().slice(0, 10);
  }

  const valor = Number(line.slice(37, 47)) / 100;
  const bancoCodigo = line.slice(0, 3);
  const moeda = line[3] === "9" ? "BRL (Real)" : `Codigo ${line[3]}`;

  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "boleto",
      valido: dv1Ok && dv2Ok && dv3Ok && dvGeralOk,
      checks: { campo1: dv1Ok, campo2: dv2Ok, campo3: dv3Ok, dv_geral: dvGeralOk },
      banco_codigo: bancoCodigo,
      moeda,
      fator_vencimento: fator,
      vencimento,
      valor,
      codigo_barras: barcode,
      linha_digitavel: line,
    },
  };
}

function tlv(id, value) {
  const s = String(value);
  return `${id}${String(s.length).padStart(2, "0")}${s}`;
}

function crc16Ccitt(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i += 1) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function generatePixPayload({ chave, nome, cidade = "BRASIL", valor = "", txid = "***" } = {}) {
  const cleanChave = String(chave || "").trim();
  const cleanNome = cleanAscii(nome || "", 25).toUpperCase();
  const cleanCidade = cleanAscii(cidade || "BRASIL", 15).toUpperCase() || "BRASIL";
  const cleanTxid = cleanAscii(txid || "***", 25).replace(/\s+/g, "") || "***";

  if (!cleanChave || !cleanNome) {
    return {
      ok: false,
      status: 400,
      erro: "Para gerar PIX Copia e Cola, informe chave e nome do recebedor.",
    };
  }

  let amountNum = null;
  if (valor !== undefined && valor !== null && String(valor).trim() !== "") {
    const parsed = Number(String(valor).replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { ok: false, status: 400, erro: "Valor PIX invalido." };
    }
    if (parsed > 0) amountNum = parsed;
  }

  const merchantAccount = tlv("00", "br.gov.bcb.pix") + tlv("01", cleanChave);
  const parts = [
    tlv("00", "01"),
    tlv("26", merchantAccount),
    tlv("52", "0000"),
    tlv("53", "986"),
  ];
  if (amountNum !== null) {
    parts.push(tlv("54", amountNum.toFixed(2)));
  }
  parts.push(
    tlv("58", "BR"),
    tlv("59", cleanNome),
    tlv("60", cleanCidade),
    tlv("62", tlv("05", cleanTxid)),
    "6304"
  );

  const withoutCrc = parts.join("");
  const crc = crc16Ccitt(withoutCrc);

  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "pix",
      payload: `${withoutCrc}${crc}`,
      crc16: crc,
      chave: cleanChave,
      nome: cleanNome,
      cidade: cleanCidade,
      valor: amountNum,
      txid: cleanTxid,
    },
  };
}

function parseEmvTlv(str) {
  const map = {};
  let pos = 0;
  while (pos + 4 <= str.length) {
    const tag = str.slice(pos, pos + 2);
    const lenStr = str.slice(pos + 2, pos + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) break;
    const len = Number(lenStr);
    const end = pos + 4 + len;
    if (end > str.length) break;
    map[tag] = str.slice(pos + 4, end);
    pos = end;
  }
  return { map, consumed: pos };
}

export function decodePixPayload(rawPayload) {
  const clean = String(rawPayload || "").trim();
  if (clean.length < 24 || !clean.startsWith("00")) {
    return {
      ok: false,
      status: 400,
      erro: "Payload PIX Copia e Cola invalido (deve iniciar no padrao EMV 000201...).",
    };
  }

  const { map, consumed } = parseEmvTlv(clean);
  if (!map["00"] || (!map["26"] && !map["27"])) {
    return {
      ok: false,
      status: 400,
      erro: "Estrutura EMV nao reconhecida como QR Code PIX valido.",
    };
  }

  let maiRaw = map["26"] || "";
  if (!maiRaw) {
    for (let t = 27; t <= 51; t += 1) {
      if (map[String(t)]) {
        maiRaw = map[String(t)];
        break;
      }
    }
  }
  const mai = parseEmvTlv(maiRaw).map;
  const addData = map["62"] ? parseEmvTlv(map["62"]).map : {};

  const hasCrcTag = clean.slice(-8, -4) === "6304";
  const crcInformado = hasCrcTag ? clean.slice(-4).toUpperCase() : (map["63"] || "").toUpperCase();
  const crcCalculado = hasCrcTag ? crc16Ccitt(clean.slice(0, -4)) : null;
  const crcValido = Boolean(crcCalculado && crcInformado === crcCalculado && consumed === clean.length);

  const gui = mai["00"] || null;
  const guiOk = String(gui || "").toLowerCase() === "br.gov.bcb.pix";
  const valorNum = map["54"] ? Number(map["54"]) : null;

  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "pix_decode",
      valido: crcValido && guiOk,
      crc_valido: crcValido,
      crc_informado: crcInformado || null,
      crc_calculado: crcCalculado,
      modalidade: map["01"] === "12" ? "Dinamico (uso unico/API)" : "Estatico",
      gui,
      chave: mai["01"] || null,
      info_adicional: mai["02"] || null,
      url_dinamica: mai["25"] || null,
      recebedor: map["59"] || null,
      cidade: map["60"] || null,
      pais: map["58"] || null,
      valor: Number.isFinite(valorNum) ? valorNum : null,
      txid: addData["05"] || null,
      mcc: map["52"] || null,
      moeda: map["53"] === "986" ? "BRL" : (map["53"] || "Desconhecida"),
    },
  };
}

export function decodeCnjProcess(rawNpu) {
  const digits = onlyDigits(rawNpu);
  if (digits.length !== 20) {
    return {
      ok: false,
      status: 400,
      erro: `Numero CNJ (NPU) deve ter 20 digitos no padrao NNNNNNN-DD.AAAA.J.TR.OOOO (recebido: ${digits.length}).`,
    };
  }

  const seq = digits.slice(0, 7);
  const dvInformado = digits.slice(7, 9);
  const ano = Number(digits.slice(9, 13));
  const j = digits[13];
  const tr = digits.slice(14, 16);
  const origem = digits.slice(16, 20);

  const r1 = Number(seq) % 97;
  const r2 = Number(`${r1}${digits.slice(9, 13)}${j}${tr}`) % 97;
  const r3 = Number(`${r2}${origem}00`) % 97;
  const dvCalculado = String(98 - r3).padStart(2, "0");
  const valido = dvInformado === dvCalculado && Boolean(RAMOS_JUSTICA[j]);

  let tribunalSigla = "Desconhecido";
  let datajudAlias = null;
  const trNum = Number(tr);

  if (j === "1") { tribunalSigla = "STF"; datajudAlias = null; }
  else if (j === "2") { tribunalSigla = "CNJ"; datajudAlias = null; }
  else if (j === "3") { tribunalSigla = "STJ"; datajudAlias = "stj"; }
  else if (j === "4" && trNum >= 1 && trNum <= 6) {
    tribunalSigla = `TRF-${trNum}`;
    datajudAlias = `trf${trNum}`;
  } else if (j === "5") {
    if (tr === "00") { tribunalSigla = "TST"; datajudAlias = "tst"; }
    else if (trNum >= 1 && trNum <= 24) { tribunalSigla = `TRT-${trNum}`; datajudAlias = `trt${trNum}`; }
  } else if (j === "6") {
    if (tr === "00") { tribunalSigla = "TSE"; datajudAlias = "tse"; }
    else if (TJ_UFS[tr]) { tribunalSigla = `TRE-${TJ_UFS[tr]}`; datajudAlias = `tre-${TJ_UFS[tr].toLowerCase()}`; }
  } else if (j === "7") {
    tribunalSigla = tr === "00" ? "STM" : `CJM-${tr}`;
    datajudAlias = "stm";
  } else if (j === "8" && TJ_UFS[tr]) {
    const uf = TJ_UFS[tr];
    tribunalSigla = uf === "DF" ? "TJDFT" : `TJ${uf}`;
    datajudAlias = uf === "DF" ? "tjdft" : `tj${uf.toLowerCase()}`;
  } else if (j === "9") {
    tribunalSigla = tr === "13" ? "TJMMG" : tr === "21" ? "TJMRS" : tr === "26" ? "TJMSP" : `TJM-${tr}`;
    datajudAlias = tr === "13" ? "tjmmg" : tr === "21" ? "tjmrs" : tr === "26" ? "tjmsp" : null;
  }

  const formatado = `${seq}-${dvInformado}.${digits.slice(9, 13)}.${j}.${tr}.${origem}`;
  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "cnj",
      valido,
      numero_formatado: formatado,
      numero_limpo: digits,
      sequencial: seq,
      dv_informado: dvInformado,
      dv_calculado: dvCalculado,
      ano,
      ramo_codigo: j,
      ramo_justica: RAMOS_JUSTICA[j] || "Desconhecido",
      tribunal_codigo: tr,
      tribunal_sigla: tribunalSigla,
      datajud_alias: datajudAlias,
      unidade_origem: origem,
    },
  };
}

export function validatePlate(rawPlate) {
  const placa = String(rawPlate || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const isAntigo = /^[A-Z]{3}[0-9]{4}$/.test(placa);
  const isMercosul = /^[A-Z]{3}[0-9][A-Z][0-9]{2}$/.test(placa);

  if (!isAntigo && !isMercosul) {
    return {
      ok: false,
      status: 400,
      erro: "Placa invalida. Informe 7 caracteres no padrao antigo (ABC1234) ou Mercosul (ABC1D23).",
    };
  }

  const digitToLetter = "ABCDEFGHIJ";
  let equivalente = null;
  if (isAntigo) {
    const ch = digitToLetter[Number(placa[4])];
    equivalente = `${placa.slice(0, 4)}${ch}${placa.slice(5)}`;
  } else {
    const idx = digitToLetter.indexOf(placa[4]);
    if (idx >= 0) {
      equivalente = `${placa.slice(0, 4)}${idx}${placa.slice(5)}`;
    }
  }

  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "placa",
      valido: true,
      placa,
      formato_exibicao: `${placa.slice(0, 3)}-${placa.slice(3)}`,
      padrao: isMercosul ? "Mercosul" : "Antigo (Cinza)",
      equivalente,
      aviso: "Validacao sintatica e conversao DENATRAN/Mercosul. Para proprietario/RENAVAM/roubo, conecte sua API Veicular em Conectores.",
    },
  };
}
