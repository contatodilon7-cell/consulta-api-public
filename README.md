# CONSULTA BR · Painel Unificado v2.1

API Node.js 22 ESM (zero dependências externas) e painel calmo separado por módulos para consulta de dados públicos multi-fonte, score técnico/cadastral público, fotos de acervos abertos, metadados públicos de BIN (sem live/CVV) e base de estudos de TI & Bancos.

## 6 Abas Separadas no Painel

1. **Dados Gerais** (`GET /api/buscar?q=...`): CEP (3 fontes + Maps), CNPJ completo (QSA, CNAEs, Simples/MEI), Bancos (`COMPE/ISPB`), Domínio (`DNS + Registro.br/RDAP + TLS/SSL`), IP, DDD, UF/IBGE, Feriados, Wikipedia PT, com indicador automático `precisao`.
2. **Score** (`GET /api/score?q=...`): Pontuação transparente `0–100` para Domínio, CNPJ público, IP, CEP ou metadados BIN. Não consulta score privado de CPF/Serasa.
3. **Fotos** (`GET /api/fotos?q=...&limite=12`): Galeria de imagens públicas via Openverse (CC) + Wikipedia PT (`pageimages`). Não busca fotos pessoais/privadas.
4. **BIN & Estudo** (`GET /api/bin/:bin`, `GET /api/bins`, `POST /api/security/flow`): Metadados públicos (32 prefixos BR + base global pública) e fluxo acadêmico com Luhn. Bloqueia `live/fail/cvv/gateway` com HTTP `403`.
5. **Base de Estudos** (`GET/POST/DELETE /api/registros`): 20 temas estruturados de concurso TI & Mercado Bancário com filtro por categoria e busca ranqueada (`relevancia_score`).
6. **Mercado & API**: Câmbio em tempo real (`USD/EUR/GBP/BTC`), Taxas (`SELIC/CDI/IPCA`), FIPE, NCM, saúde das fontes externas (`/api/fontes`), métricas (`/api/stats`) e OpenAPI 3.0.3 (`/api/docs`).

## Como rodar local e testar

```powershell
cd C:\Users\Administrator\OpenBot\Agents\agent-39ff1355-340b-4198-943d-97cf74dd9da5\concurso-ti\projetos\api-consulta
npm test
npm start
```

Painel local: `http://127.0.0.1:3848/`.
