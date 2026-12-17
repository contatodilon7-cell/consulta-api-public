// Ferramentas empresariais e fiscais puras: CPF, NF-e (44d), Boleto FEBRABAN (47d) e PIX EMV CRC16.
import { onlyDigits } from "./validators.js";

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

export function validateCpf(raw) {
  const digits = onlyDigits(raw);
  if (digits.length !== 11) {
    return {
      ok: false,
      status: 400,
      erro: "CPF deve conter exatamente 11 digitos.",
    };
  }

  let valido = true;
  if (/^(\d)\1{10}$/.test(digits)) {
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
  return {
    ok: true,
    status: 200,
    dados: {
      tipo: "cpf",
      valido,
      formatado,
      aviso: "Validacao matematica de digito verificador apenas (nao consulta dados pessoais).",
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
