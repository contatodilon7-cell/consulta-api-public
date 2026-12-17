# CONSULTA BR · API de Consulta Geral + BIN (v2.0)

Painel único (Node.js 22 ESM, zero dependências externas) com visual limpo inspirado no DispatchBrazil para consultar dados públicos multi-fonte, metadados públicos de BIN (sem live/fail ou CVV) e base local de estudos.

## Arquitetura multi-fonte

```text
Entrada (?q=...) ─▶ Deteccao automatica ─┬─ CEP (BrasilAPI v2 -> ViaCEP -> AwesomeAPI + Maps)
                                          ├─ CNPJ (Mod-11 + BrasilAPI -> MinhaReceita + QSA/CNAEs)
                                          ├─ BIN (Catalogo BR 32 prefixos -> HandyAPI global) + Luhn
                                          ├─ Dominio (DNS A/AAAA/CNAME/MX/NS/TXT/SOA + Registro.br/RDAP + TLS/SSL)
                                          ├─ IP (RFC privado + ipwho.is -> ipapi.co + PTR)
                                          ├─ Mercado (Cambio AwesomeAPI + Taxas BCB + FIPE + NCM)
                                          ├─ Brasil (Bancos COMPE/ISPB + DDD + UF/IBGE + Feriados)
                                          └─ Wikipedia PT + Base Local editavel (data/registros.json)
```

## Escopo de segurança

- **Incluído:** dados públicos abertos, metadados públicos de BIN (banco, bandeira, tipo, nível, país) e Luhn acadêmico em número de teste.
- **Bloqueado (HTTP 403):** qualquer verificação `live/fail`, `CVV/CVC`, gateway/cobrança ou score de aprovação.

## Rotas principais

| Método | Rota | O que faz |
| :--- | :--- | :--- |
| `GET` | `/api/buscar?q=...&tipo=auto` | Busca universal com detecção automática |
| `GET` | `/api/cep/:cep` | CEP em cascata (3 fontes) + coordenadas |
| `GET` | `/api/cnpj/:cnpj` | CNPJ completo (QSA, CNAEs, Simples/MEI, capital social) |
| `GET` | `/api/bin/:bin` e `GET /api/bins` | Metadados públicos de BIN (6 a 8 dígitos) |
| `GET` | `/api/security/luhn?pan=...` | Validação matemática Luhn em número de teste |
| `POST` | `/api/security/flow` | Pipeline acadêmico: BIN + consistência + Luhn |
| `GET` | `/api/dns/:dominio` | DNS completo + Registro.br/RDAP + certificado TLS/SSL |
| `GET` | `/api/ip/:ip` | Escopo privado/público + ASN/geo + PTR |
| `GET` | `/api/cambio` | Dólar, Euro, Libra e Bitcoin em tempo real |
| `GET` | `/api/taxas` | Taxas oficiais (`SELIC`, `CDI`, `IPCA`) |
| `GET` | `/api/ncm?q=...` | Busca de códigos fiscais NCM |
| `GET` | `/api/fipe/marcas/:tipo` / `/api/fipe/preco/:codigo` | Marcas e valores na Tabela FIPE |
| `GET` | `/api/bancos` / `/api/bancos/:codigo` | Bancos brasileiros (`COMPE` e `ISPB`) |
| `GET` | `/api/ddd/:ddd` / `/api/uf/:sigla` / `/api/feriados/:ano` | DDD, estados/municípios IBGE e feriados |
| `GET` | `/api/wiki?q=...` | Busca e resumo na Wikipedia PT |
| `GET` | `/api/fontes` | Ping em tempo real e latência das fontes externas |
| `GET/POST/DELETE` | `/api/registros` | CRUD da base local (`data/registros.json`) |
| `GET` | `/api/stats` / `/api/docs` / `/health` | Métricas de cache, OpenAPI 3.0.3 e saúde |

## Como rodar local

```powershell
cd C:\Users\Administrator\OpenBot\Agents\agent-39ff1355-340b-4198-943d-97cf74dd9da5\concurso-ti\projetos\api-consulta
npm start
```

Ou clique em `ABRIR.bat`. Acesse `http://127.0.0.1:3848/`.

## Testes

```powershell
npm test
```
