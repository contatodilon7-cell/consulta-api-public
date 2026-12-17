// Especificacao OpenAPI 3.0.3 v3.0 gerada dinamicamente para /api/docs.

export function buildOpenApiSpec(baseUrl = "http://127.0.0.1:3848") {
  return {
    openapi: "3.0.3",
    info: {
      title: "CONSULTA BR · Central Empresarial, Fiscal & TI (v3.0)",
      version: "3.0.0",
      description:
        "Painel empresarial e de estudos: Dossie CNPJ (Due Diligence + IE + DNS/TLS), Consulta em Lote, NF-e 44d, Boleto FEBRABAN 47d, PIX EMV CRC16, Banco Central SGS (SELIC, IPCA, IGP-M, PTAX), Score publico, Fotos abertas, BIN metadados (sem live/CVV) e 26 guias.",
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/health": { get: { summary: "Estado do servidor", responses: { 200: { description: "OK" } } } },
      "/api/dossie/{cnpj}": {
        get: {
          summary: "Dossie Empresarial Completo (Receita + IE + Score + CEP + Dominio/TLS + Alertas)",
          parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Dossie completo" }, 400: { description: "CNPJ invalido" } },
        },
      },
      "/api/lote": {
        post: {
          summary: "Consulta em lote (ate 20 itens de CNPJ, CEP, dominio ou banco)",
          responses: { 200: { description: "Resultados em lote" }, 400: { description: "Entrada invalida" } },
        },
      },
      "/api/validar": {
        post: {
          summary: "Ferramentas fiscais/financeiras: nfe (44d), boleto (47d), cpf, cnpj e gerador pix EMV",
          responses: { 200: { description: "Validado ou payload gerado" }, 400: { description: "Erro de validacao" } },
        },
      },
      "/api/bcb": {
        get: { summary: "Series oficiais Banco Central SGS (SELIC, IPCA, IGP-M, Dolar PTAX)", responses: { 200: { description: "Indicadores BCB" } } },
      },
      "/api/atualizacoes": {
        get: { summary: "Status da sincronizacao local e novidades da plataforma", responses: { 200: { description: "Status" } } },
      },
      "/api/atualizacoes/sync": {
        post: { summary: "Sincroniza e salva snapshot das bases oficiais", responses: { 200: { description: "Sincronizado" } } },
      },
      "/api/buscar": {
        get: {
          summary: "Busca universal com deteccao automatica e score de precisao",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            { name: "tipo", in: "query", required: false, schema: { type: "string" } },
          ],
          responses: { 200: { description: "Resultado" } },
        },
      },
      "/api/score": {
        get: {
          summary: "Score tecnico/cadastral publico (0-100)",
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Score e criterios" } },
        },
      },
      "/api/fotos": {
        get: {
          summary: "Fotos publicas (Openverse + Wikipedia PT)",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            { name: "limite", in: "query", required: false, schema: { type: "integer" } },
          ],
          responses: { 200: { description: "Galeria" } },
        },
      },
      "/api/cep/{cep}": { get: { summary: "CEP multi-fonte", parameters: [{ name: "cep", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "CEP" } } } },
      "/api/cnpj/{cnpj}": { get: { summary: "CNPJ completo 3 fontes", parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "CNPJ" } } } },
      "/api/bin/{bin}": { get: { summary: "Metadados publicos BIN (6-8d)", parameters: [{ name: "bin", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "BIN" } } } },
      "/api/bins": { get: { summary: "Catalogo BR de BINs", responses: { 200: { description: "Lista BIN" } } } },
      "/api/security/luhn": { get: { summary: "Luhn academico", responses: { 200: { description: "Luhn" } } } },
      "/api/security/flow": { post: { summary: "Fluxo consistencia BIN + Luhn (403 em live/cvv)", responses: { 200: { description: "Relatorio" } } } },
      "/api/bancos": { get: { summary: "Bancos COMPE/ISPB", responses: { 200: { description: "Bancos" } } } },
      "/api/bancos/{codigo}": { get: { summary: "Banco por codigo COMPE", parameters: [{ name: "codigo", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Banco" } } } },
      "/api/dns/{dominio}": { get: { summary: "DNS, Registro.br/RDAP e TLS", parameters: [{ name: "dominio", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "DNS" } } } },
      "/api/ip/{ip}": { get: { summary: "IP publico/privado, ASN e PTR", parameters: [{ name: "ip", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "IP" } } } },
      "/api/cambio": { get: { summary: "Cotacoes USD, EUR, GBP, BTC", responses: { 200: { description: "Cambio" } } } },
      "/api/taxas": { get: { summary: "Taxas SELIC, CDI, IPCA", responses: { 200: { description: "Taxas" } } } },
      "/api/ncm": { get: { summary: "NCM fiscal", responses: { 200: { description: "NCM" } } } },
      "/api/fipe/marcas/{tipo}": { get: { summary: "Marcas FIPE", parameters: [{ name: "tipo", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Marcas" } } } },
      "/api/fipe/preco/{codigo}": { get: { summary: "Preco FIPE", parameters: [{ name: "codigo", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Preco" } } } },
      "/api/ddd/{ddd}": { get: { summary: "DDD e cidades", parameters: [{ name: "ddd", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "DDD" } } } },
      "/api/feriados/{ano}": { get: { summary: "Feriados nacionais", parameters: [{ name: "ano", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Feriados" } } } },
      "/api/uf/{sigla}": { get: { summary: "UF e municipios IBGE", parameters: [{ name: "sigla", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "UF" } } } },
      "/api/wiki": { get: { summary: "Wikipedia PT", responses: { 200: { description: "Wiki" } } } },
      "/api/fontes": { get: { summary: "Saude das fontes externas", responses: { 200: { description: "Fontes" } } } },
      "/api/registros": { get: { summary: "Base de estudos (26+ guias)", responses: { 200: { description: "Lista" } } }, post: { summary: "Novo guia", responses: { 201: { description: "Criado" } } } },
      "/api/registros/{id}": { delete: { summary: "Remove guia", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Removido" } } } },
      "/api/stats": { get: { summary: "Metricas e hit-rate", responses: { 200: { description: "Stats" } } } },
      "/api/docs": { get: { summary: "OpenAPI 3.0.3", responses: { 200: { description: "JSON" } } } },
    },
  };
}
