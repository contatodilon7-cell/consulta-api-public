// Validadores, normalizadores, Luhn academico e deteccao automatica de tipo.
import net from "node:net";

export const FORBIDDEN_KEYS = [
  "cvv",
  "cvc",
  "cid",
  "security_code",
  "live",
  "fail",
  "die",
  "gateway",
  "charge",
  "authorize",
  "auth_code",
  "track",
  "magnetic",
  "pin",
  "checker_live",
];

export const VALID_UFS = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO",
  "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI",
  "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

const CAMBIO_KEYWORDS = new Set([
  "dolar", "euro", "libra", "bitcoin", "btc", "usd", "eur",
  "cambio", "cotacao", "cotacoes", "moedas",
]);

export function normalizeText(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function onlyDigits(str) {
  return String(str || "").replace(/\D/g, "");
}

export function findForbiddenKey(obj) {
  if (!obj || typeof obj !== "object") return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findForbiddenKey(item);
      if (found) return found;
    }
    return null;
  }
  for (const [key, value] of Object.entries(obj)) {
    const low = key.toLowerCase().trim();
    if (FORBIDDEN_KEYS.includes(low)) {
      return low;
    }
    const nested = findForbiddenKey(value);
    if (nested) return nested;
  }
  return null;
}

export function isValidCnpj(raw) {
  const digits = onlyDigits(raw);
  if (digits.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(digits)) return false;

  const calcDigit = (slice, weights) => {
    let sum = 0;
    for (let i = 0; i < weights.length; i += 1) {
      sum += Number(slice[i]) * weights[i];
    }
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };

  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = calcDigit(digits.slice(0, 12), w1);
  if (d1 !== Number(digits[12])) return false;

  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d2 = calcDigit(digits.slice(0, 13), w2);
  return d2 === Number(digits[13]);
}

export function luhnCheck(raw) {
  const digits = onlyDigits(raw);
  if (digits.length < 13 || digits.length > 19) {
    return {
      ok: false,
      error: "Para testar Luhn academico, informe de 13 a 19 digitos numericos de teste.",
    };
  }

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }

  const checkDigit = Number(digits[digits.length - 1]);
  const remainder = sum % 10;
  const expectedCheckDigit = (checkDigit - remainder + 10) % 10;

  return {
    ok: true,
    valid: remainder === 0,
    length: digits.length,
    masked: `${digits.slice(0, 6)}******${digits.slice(-4)}`,
    check_digit: checkDigit,
    expected_check_digit: expectedCheckDigit,
  };
}

export function guessScheme(bin) {
  const d = onlyDigits(bin).slice(0, 6);
  if (d.length < 6) return "Desconhecida";
  const n2 = Number(d.slice(0, 2));
  const n4 = Number(d.slice(0, 4));
  if (d[0] === "4") return "Visa";
  if ((n2 >= 51 && n2 <= 55) || (n4 >= 2221 && n4 <= 2720)) return "Mastercard";
  if (n2 === 34 || n2 === 37) return "American Express";
  if (d.startsWith("50") || d.startsWith("65") || d.startsWith("636") || d.startsWith("506")) {
    return "Elo";
  }
  if (d[0] === "6") return "Discover/Elo";
  return "Desconhecida";
}

export function isPrivateIp(ip) {
  const trimmed = String(ip || "").trim().toLowerCase();
  if (net.isIPv4(trimmed)) {
    const parts = trimmed.split(".").map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(trimmed)) {
    if (trimmed === "::1" || trimmed === "::") return true;
    if (trimmed.startsWith("fe80:") || trimmed.startsWith("fc") || trimmed.startsWith("fd")) {
      return true;
    }
    if (trimmed.startsWith("::ffff:")) {
      return isPrivateIp(trimmed.slice(7));
    }
    return false;
  }
  return false;
}

export function extractDomain(input) {
  let raw = String(input || "").trim();
  if (!raw || /\s/.test(raw)) return null;

  raw = raw.replace(/^https?:\/\//i, "");
  raw = raw.split(/[/?#]/)[0];
  raw = raw.replace(/:\d+$/, "");
  raw = raw.replace(/\.+$/, "").toLowerCase();

  if (!raw || net.isIP(raw) !== 0) return null;
  if (!raw.includes(".") || raw.length > 253) return null;

  const labels = raw.split(".");
  const labelRe = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (labels.some((label) => !labelRe.test(label))) return null;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,24}$/.test(tld)) return null;

  return raw;
}

export function detectQueryType(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { tipo: "vazio", normalized: "" };
  }

  if (net.isIP(trimmed) !== 0) {
    return { tipo: "ip", normalized: trimmed };
  }

  if (/^\d{6}-\d$/.test(trimmed)) {
    return { tipo: "fipe", normalized: trimmed };
  }

  if (/^\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}$/.test(trimmed)) {
    return { tipo: "cnpj", normalized: onlyDigits(trimmed) };
  }

  if (/^\d{5}-?\d{3}$/.test(trimmed)) {
    return { tipo: "cep", normalized: onlyDigits(trimmed) };
  }

  if (/^\d{6}$/.test(trimmed)) {
    return { tipo: "bin", normalized: trimmed };
  }

  if (/^\d{4}$/.test(trimmed)) {
    const year = Number(trimmed);
    if (year >= 1900 && year <= 2199) {
      return { tipo: "feriados", normalized: trimmed };
    }
  }

  if (/^\d{3}$/.test(trimmed)) {
    return { tipo: "banco", normalized: trimmed };
  }

  if (/^\d{2}$/.test(trimmed)) {
    const ddd = Number(trimmed);
    if (ddd >= 11 && ddd <= 99) {
      return { tipo: "ddd", normalized: trimmed };
    }
  }

  const norm = normalizeText(trimmed);
  if (["selic", "cdi", "ipca", "taxas", "juros"].includes(norm)) {
    return { tipo: "taxas", normalized: norm };
  }

  if (CAMBIO_KEYWORDS.has(norm)) {
    return { tipo: "cambio", normalized: norm };
  }

  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper) && VALID_UFS.has(upper)) {
    return { tipo: "uf", normalized: upper };
  }

  const domain = extractDomain(trimmed);
  if (domain) {
    return { tipo: "dominio", normalized: domain };
  }

  return { tipo: "geral", normalized: trimmed };
}
