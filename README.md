# SMART CONSULTAS BR · Painel Empresarial de Buscas 360° (v4.0.0)

Central de consultas e inteligência empresarial sem dependências externas (Node.js 22 ESM), construída no layout modular em grade de cartões (estilo **Smart Azul** + **Dark Pro** + **Dispatch Verde BR**), unindo bases oficiais abertas do Brasil, descoberta automática de CNPJ por nome/domínio/e-mail, busca em **Base Própria (CSV/JSON)** e conectores BYO-API plugáveis.

## Principais Capacidades (v4.0.0)

- **Puxar Tudo 360°** (`GET /api/puxar-tudo?q=...`): detecta automaticamente CNPJ, Nome de Empresa/Marca, E-mail Corporativo, Domínio `.br`, Placa Veicular, Processo CNJ 20 dígitos, CEP, IP, NF-e 44d, Boleto 47d ou PIX EMV e cruza os dados em uma ficha única.
- **Dossiê CNPJ & Receita Multi-Fonte** (`GET /api/dossie/:cnpj`, `/api/cnpj/:cnpj`, `/api/rdap/cnpj/:cnpj`): cascata de 3 fontes da Receita Federal (`BrasilAPI` -> `MinhaReceita` -> `CNPJ.ws`) + Inscrição Estadual (SINTEGRA público) + entidade NIC.br RDAP + QSA + CEP sede + auditoria DNS/TLS + score cadastral + impressão executiva em PDF.
- **Busca por Nome & E-mail -> CNPJ** (`GET /api/empresa/nome?q=...`, `GET /api/email/:email`): resolve titularidade legal e CNPJ via RDAP Registro.br, Base Própria, CVM e BCB PIX SPI.
- **BCB, PIX SPI, CVM, NCM & FIPE** (`/api/bcb`, `/api/cambio`, `/api/pix/participantes`, `/api/cvm/corretoras`, `/api/ncm`, `/api/fipe/*`): séries SGS oficiais (SELIC, IPCA, IGP-M, PTAX), 880+ participantes PIX, corretoras CVM e navegação Marca -> Modelo -> Preço FIPE.
- **Validadores & Decodificadores Oficiais** (`POST /api/validar`): CPF com região fiscal emissora (`cpf`), CNPJ (`cnpj`), Chave NF-e/CT-e 44d (`nfe`), Boleto FEBRABAN regra 2025 (`boleto`), Gerador PIX EMV CRC16 (`pix`), Decodificador PIX EMV (`pix_decode`), Processo CNJ Mod-97 20 dígitos (`cnj`) e Placa antigo/Mercosul (`placa`).
- **Base Própria, Histórico & Casos** (`/api/base*`, `/api/historico`, `/api/casos*`): motor de busca tolerante a acentos com importação CSV/JSON até 2 MB, trilha de auditoria e pastas de casos.
- **Conectores Plugáveis BYO-API** (`/api/conectores*`): suporte pronto para **DataJud CNJ**, **Portal da Transparência CGU (CEIS/CNEP)**, **API Veicular REST** e **KYC Comercial REST**.

## Execução e Testes

```bash
npm start
npm test
```

Escuta por padrão em `http://127.0.0.1:3848` (`HOST=0.0.0.0` configurado no `Dockerfile`). Opcionalmente defina `API_KEY` para exigir o cabeçalho `X-API-Key` nas rotas `/api/*`.

## Escopo Ético e Segurança

Não executa checagem de cartões live/fail, CVV ou saldo (`POST /api/security/flow` com `cvv`/`live` retorna `HTTP 403`; PAN completo em `/api/bin/:bin` retorna `HTTP 400`), nem consulta bases privadas protegidas por sigilo. Credenciais salvas nos conectores ficam apenas em `data/conectores.json` (excluído do Docker/Git) e retornam mascaradas pela API.
