# CONSULTA BR · API & Central Empresarial, Fiscal e TI (v3.0.0)

Central unificada de consultas públicas brasileiras e ferramentas operacionais reais para empresários, equipes de compliance/financeiro e estudantes de TI, construída em Node.js 22 ESM sem dependências externas.

## Módulos do Painel (7 Abas Separadas)

1. **Empresarial (`tab-empresarial`)**
   - **Dossiê CNPJ Due Diligence** (`GET /api/dossie/:cnpj`): cascata de 3 provedores da Receita Federal (`BrasilAPI` -> `ReceitaWS` -> `CNPJ.ws`) + Inscrições Estaduais (`CNPJ.ws` / SINTEGRA público), Quadro Societário (QSA), CNAEs, CEP da sede, auditoria de domínio/TLS do e-mail, alertas de conformidade, score cadastral (0–100), **Imprimir/PDF** (`@media print` executivo), **Copiar JSON** e **Baixar CSV**.
   - **Consulta em Lote CSV/Lista** (`POST /api/lote`): processa até 20 itens (`cnpj`, `cep`, `dominio`, `banco`) com controle de concorrência e exportação em CSV UTF-8 BOM.
   - **Ferramentas Fiscais & Financeiras** (`POST /api/validar`):
     - Decodificador oficial de **Chave NF-e / NFC-e (44 dígitos)** com cálculo de dígito verificador Módulo-11 e lookup automático do CNPJ emitente.
     - Validador **Boleto Bancário FEBRABAN (47 dígitos)** com checagem dos 3 campos Módulo-10, DV geral Módulo-11, código/nome do banco e fator de vencimento atualizado (inclusive rollover de 2025).
     - **Gerador PIX Estático EMV / CRC16-CCITT** no padrão oficial do Banco Central do Brasil.
     - Validador matemático **CPF / CNPJ** (Módulo-11).
2. **Blocos de Consulta (`tab-busca`)**: 10 blocos independentes separados (`CEP`, `CNPJ`, `Bancos`, `DNS/SSL`, `IP`, `DDD`, `UF`, `Feriados`, `Busca Geral` e `NCM/FIPE`).
3. **Score (`tab-score`)**: avaliação técnica e cadastral de `0–100` para domínios, CNPJs, IPs e CEPs.
4. **Fotos (`tab-fotos`)**: pesquisa de imagens públicas (`Openverse` + `Wikipedia PT`) com atribuição e licença.
5. **BIN & Estudo (`tab-bin`)**: metadados públicos de BIN (catálogo BR de 32 prefixos + lookup público) e validador matemático Luhn ISO/IEC 7812 estritamente para fins acadêmicos (sem checagem live/saldo/gateway).
6. **Base de Estudos (`tab-estudos`)**: 26+ guias estruturados (TI, Gestão Empresarial, Compliance, Fiscal, Financeiro, LGPD e Cloud) com ranking de relevância, exportação JSON e CRUD local.
7. **Mercado & Atualizações (`tab-mercado`)**: indicadores oficiais ao vivo do **Banco Central SGS** (`GET /api/bcb` — SELIC Meta, IPCA, IGP-M e Dólar PTAX), câmbio e conversor (`GET /api/cambio`), monitoramento das fontes externas (`GET /api/fontes`) e sincronização manual (`POST /api/atualizacoes/sync`).

## Execução Local e Testes

```bash
npm start
npm test
```

Por padrão escuta em `http://127.0.0.1:3848` (em contêiner Docker usar `HOST=0.0.0.0`, já configurado no `Dockerfile`). Opcionalmente defina `API_KEY` para exigir `X-API-Key` nas rotas `/api/*` (exceto `/health` e `/api/docs`).

## Escopo Ético e Segurança

Este projeto não implementa checagem de cartões ativos (live/dead), CVV, força bruta ou consultas a bases privadas protegidas por sigilo. Requisições ao fluxo `/api/security/flow` com chaves bloqueadas (como `cvv` ou `live`) retornam `HTTP 403`.
