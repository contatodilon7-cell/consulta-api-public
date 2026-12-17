// Especificacao OpenAPI 3.0.3 v2.0 gerada dinamicamente para /api/docs.

export function buildOpenApiSpec(baseUrl = "http://127.0.0.1:3848") {
  return {
    openapi: "3.0.3",
    info: {
      title: "API de Consulta Geral + BIN (Painel Unico v2)",
      version: "2.0.0",
      description:
        "API unificada para consulta de dados publicos (CEP, CNPJ completo com QSA, Bancos COMPE/ISPB, DNS/RDAP/TLS, IP, Cambio, Taxas, FIPE, NCM, DDD, Feriados, UF/IBGE, Wikipedia), metadados publicos de BIN (sem live/fail ou CVV) e base local de estudos.",
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/health": {
        get: { summary: "Estado do servidor", responses: { 200: { description: "OK" } } },
      },
      "/api/buscar": {
        get: {
          summary: "Busca universal com deteccao automatica de tipo",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            {
              name: "tipo",
              in: "query",
              required: false,
              schema: {
                type: "string",
                enum: [
                  "auto", "cep", "cnpj", "bin", "banco", "dominio", "ip",
                  "ddd", "feriados", "taxas", "cambio", "uf", "fipe", "ncm",
                  "wiki", "local", "geral",
                ],
              },
            },
          ],
          responses: { 200: { description: "Resultado normalizado" } },
        },
      },
      "/api/cep/{cep}": {
        get: {
          summary: "Consulta CEP (BrasilAPI v2 + ViaCEP + AwesomeAPI)",
          parameters: [{ name: "cep", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Endereco e coordenadas" }, 404: { description: "Nao encontrado" } },
        },
      },
      "/api/cnpj/{cnpj}": {
        get: {
          summary: "Valida modulo 11 e consulta CNPJ completo (BrasilAPI + MinhaReceita)",
          parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Dados cadastrais e QSA" }, 400: { description: "CNPJ invalido" } },
        },
      },
      "/api/bin/{bin}": {
        get: {
          summary: "Consulta metadados publicos de BIN (catalogo BR + fallback global; sem live/CVV)",
          parameters: [{ name: "bin", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Banco, bandeira, tipo, nivel, pais" }, 400: { description: "BIN invalida" } },
        },
      },
      "/api/bins": {
        get: {
          summary: "Lista catalogo local de BINs para estudo",
          parameters: [{ name: "q", in: "query", required: false, schema: { type: "string" } }],
          responses: { 200: { description: "Lista de metadados BIN" } },
        },
      },
      "/api/security/luhn": {
        get: {
          summary: "Valida digito verificador Luhn em numero de teste",
          parameters: [{ name: "pan", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Resultado matematico Luhn" } },
        },
      },
      "/api/security/flow": {
        post: {
          summary: "Pipeline academico: metadados BIN + consistencia + Luhn (bloqueia campos live/CVV)",
          responses: { 200: { description: "Relatorio academico" }, 403: { description: "Escopo bloqueado" } },
        },
      },
      "/api/bancos": {
        get: {
          summary: "Lista ou filtra bancos brasileiros (COMPE e ISPB)",
          parameters: [{ name: "q", in: "query", required: false, schema: { type: "string" } }],
          responses: { 200: { description: "Lista de bancos" } },
        },
      },
      "/api/bancos/{codigo}": {
        get: {
          summary: "Consulta banco por codigo COMPE",
          parameters: [{ name: "codigo", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Dados do banco" } },
        },
      },
      "/api/dns/{dominio}": {
        get: {
          summary: "Resolve DNS (A, AAAA, CNAME, MX, NS, TXT, SOA), Registro.br/RDAP e certificado TLS",
          parameters: [{ name: "dominio", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Registros DNS, RDAP e TLS" } },
        },
      },
      "/api/ip/{ip}": {
        get: {
          summary: "Classifica IP privado/publico e consulta ASN/geolocalizacao + PTR",
          parameters: [{ name: "ip", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Informacoes do IP" } },
        },
      },
      "/api/cambio": {
        get: { summary: "Cotacoes em tempo real (USD, EUR, GBP, BTC em BRL)", responses: { 200: { description: "Cotacoes" } } },
      },
      "/api/taxas": {
        get: { summary: "Taxas oficiais (SELIC, CDI, IPCA)", responses: { 200: { description: "Taxas" } } },
      },
      "/api/ncm": {
        get: {
          summary: "Busca codigos e descricoes fiscais NCM",
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Lista NCM" } },
        },
      },
      "/api/fipe/marcas/{tipo}": {
        get: {
          summary: "Lista marcas da Tabela FIPE (carros, motos, caminhoes)",
          parameters: [{ name: "tipo", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Marcas FIPE" } },
        },
      },
      "/api/fipe/preco/{codigo}": {
        get: {
          summary: "Consulta valor na Tabela FIPE por codigo",
          parameters: [{ name: "codigo", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Preco FIPE" } },
        },
      },
      "/api/ddd/{ddd}": {
        get: {
          summary: "Lista estado e cidades por DDD",
          parameters: [{ name: "ddd", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Cidades do DDD" } },
        },
      },
      "/api/feriados/{ano}": {
        get: {
          summary: "Lista feriados nacionais do ano",
          parameters: [{ name: "ano", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Feriados" } },
        },
      },
      "/api/uf/{sigla}": {
        get: {
          summary: "Dados da UF e municipios via IBGE",
          parameters: [{ name: "sigla", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Dados da UF" } },
        },
      },
      "/api/wiki": {
        get: {
          summary: "Busca artigos e resumo na Wikipedia PT",
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Resultados Wikipedia" } },
        },
      },
      "/api/fontes": {
        get: { summary: "Ping em tempo real e latencia das fontes externas", responses: { 200: { description: "Status das fontes" } } },
      },
      "/api/registros": {
        get: { summary: "Lista/filtra registros da base local", responses: { 200: { description: "Registros" } } },
        post: { summary: "Cria novo registro na base local", responses: { 201: { description: "Criado" } } },
      },
      "/api/registros/{id}": {
        delete: {
          summary: "Remove registro da base local",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Removido" }, 404: { description: "Nao encontrado" } },
        },
      },
      "/api/stats": {
        get: { summary: "Metricas de execucao e hit-rate do cache", responses: { 200: { description: "Metricas" } } },
      },
      "/api/docs": {
        get: { summary: "Especificacao OpenAPI 3.0.3", responses: { 200: { description: "JSON OpenAPI" } } },
      },
    },
  };
}
