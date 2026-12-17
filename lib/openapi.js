// Especificacao OpenAPI 3.0.3 v4.0 gerada dinamicamente para /api/docs.

export function buildOpenApiSpec(baseUrl = "http://127.0.0.1:3848") {
  return {
    openapi: "3.0.3",
    info: {
      title: "SMART CONSULTAS BR · Central Empresarial 360° (v4.0)",
      version: "4.0.0",
      description:
        "Painel empresarial de buscas integradas: Puxar Tudo 360°, Dossie CNPJ (Receita + IE + NIC.br RDAP), Nome/Email/Dominio -> CNPJ, BCB SGS, PIX SPI, CVM, FIPE, Base Propria CSV/JSON, Historico/Casos e Conectores DataJud CNJ / CGU CEIS.",
    },
    servers: [{ url: baseUrl }],
    paths: {
      "/health": { get: { summary: "Estado do servidor v4.0.0", responses: { 200: { description: "OK" } } } },
      "/api/puxar-tudo": {
        get: {
          summary: "Motor Puxar Tudo 360° (auto-deteccao e cruzamento multi-fonte)",
          parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Ficha 360° consolidada" } },
        },
      },
      "/api/empresa/nome": {
        get: {
          summary: "Busca empresa por nome fantasia/marca via RDAP.br, Base Propria, CVM e BCB PIX (com ranking e filtros UF/CNAE)",
          parameters: [
            { name: "q", in: "query", required: true, schema: { type: "string" } },
            { name: "uf", in: "query", required: false, schema: { type: "string" } },
            { name: "cnae", in: "query", required: false, schema: { type: "string" } },
          ],
          responses: { 200: { description: "Empresa(s) localizada(s)" } },
        },
      },
      "/api/qsa/{cnpj}": {
        get: {
          summary: "Quadro Societario (QSA) dedicado com resumo PF/PJ, administradores e filtros por socio/qualificacao",
          parameters: [
            { name: "cnpj", in: "path", required: true, schema: { type: "string" } },
            { name: "socio", in: "query", required: false, schema: { type: "string" } },
            { name: "qualificacao", in: "query", required: false, schema: { type: "string" } },
          ],
          responses: { 200: { description: "QSA detalhado" }, 400: { description: "CNPJ invalido" } },
        },
      },
      "/api/ie/{cnpj}": {
        get: {
          summary: "Inscricoes Estaduais (SINTEGRA/SEFAZ via CNPJ.ws) + situacao na Receita Federal",
          parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Inscricoes estaduais" }, 400: { description: "CNPJ invalido" } },
        },
      },
      "/api/cpf/{cpf}": {
        get: {
          summary: "CPF em 3 niveis (1 basico, 2 contato/renda/score, 3 tudo 360) + RFB Mod-11",
          parameters: [
            { name: "cpf", in: "path", required: true, schema: { type: "string" } },
            { name: "nivel", in: "query", schema: { type: "integer", enum: [1, 2, 3], default: 3 } },
          ],
          responses: { 200: { description: "CPF no nivel pedido" }, 400: { description: "CPF invalido" } },
        },
      },
      "/api/email/{email}": {
        get: {
          summary: "Auditoria de e-mail corporativo (MX/SPF/DMARC/TLS + NIC.br CNPJ titular)",
          parameters: [{ name: "email", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Analise e empresa titular" } },
        },
      },
      "/api/rdap/cnpj/{cnpj}": {
        get: {
          summary: "Consulta entidade detentora no NIC.br RDAP por CNPJ",
          parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Entidade NIC.br" } },
        },
      },
      "/api/dossie/{cnpj}": {
        get: {
          summary: "Dossie Empresarial Completo (Receita + IE + NIC.br + Score + CEP + Dominio/TLS + Alertas)",
          parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }],
          responses: { 200: { description: "Dossie completo" }, 400: { description: "CNPJ invalido" } },
        },
      },
      "/api/lote": {
        post: {
          summary: "Consulta em lote (ate 50 itens: cnpj, cep, dominio, banco, email, empresa)",
          responses: { 200: { description: "Resultados em lote" }, 400: { description: "Entrada invalida" } },
        },
      },
      "/api/validar": {
        post: {
          summary: "Validadores: cpf (com regiao fiscal), cnpj, nfe (44d), boleto (47d), pix (EMV), pix_decode, cnj (20d Mod-97), placa",
          responses: { 200: { description: "Validado ou payload gerado" }, 400: { description: "Erro de validacao" } },
        },
      },
      "/api/pix/participantes": {
        get: {
          summary: "Participantes diretos/indiretos do PIX SPI (Banco Central)",
          parameters: [{ name: "q", in: "query", required: false, schema: { type: "string" } }],
          responses: { 200: { description: "Lista PIX" } },
        },
      },
      "/api/cvm/corretoras": {
        get: {
          summary: "Corretoras de valores registradas na CVM",
          parameters: [{ name: "q", in: "query", required: false, schema: { type: "string" } }],
          responses: { 200: { description: "Corretoras CVM" } },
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
      "/api/base": {
        get: { summary: "Busca na Base Propria indexada (empresas referencia + CSV/JSON importados)", responses: { 200: { description: "Registros" } } },
        delete: { summary: "Remove registros importados preservando referencias", responses: { 200: { description: "Limpo" } } },
      },
      "/api/base/importar": {
        post: { summary: "Importa lote CSV (ate 2 MB) ou JSON para a Base Propria", responses: { 201: { description: "Importado" } } },
      },
      "/api/base/{id}": {
        delete: { summary: "Exclui registro importado da Base Propria", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Removido" } } },
      },
      "/api/historico": {
        get: { summary: "Historico recente de consultas do painel", responses: { 200: { description: "Lista" } } },
        delete: { summary: "Limpa o historico de auditoria", responses: { 200: { description: "Limpo" } } },
      },
      "/api/casos": {
        get: { summary: "Lista pastas/casos de investigacao salvos", responses: { 200: { description: "Casos" } } },
        post: { summary: "Cria novo caso/pasta de dossie", responses: { 201: { description: "Criado" } } },
      },
      "/api/casos/{id}/item": {
        post: { summary: "Anexa consulta salva a um caso", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Atualizado" } } },
      },
      "/api/casos/{id}": {
        delete: { summary: "Remove caso salvo", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Removido" } } },
      },
      "/api/conectores": {
        get: { summary: "Lista conectores BYO-API (chaves mascaradas)", responses: { 200: { description: "Conectores" } } },
        post: { summary: "Salva credencial ou URL de conector externo", responses: { 200: { description: "Salvo" } } },
      },
      "/api/conectores/{id}/consultar": {
        post: { summary: "Executa consulta no conector (DataJud CNJ, CGU CEIS/CNEP, Veicular REST, KYC REST)", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Resultado conector" } } },
      },
      "/api/buscar": {
        get: { summary: "Busca universal (compatibilidade)", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }], responses: { 200: { description: "Resultado" } } },
      },
      "/api/score": { get: { summary: "Score tecnico/cadastral publico (0-100)", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }], responses: { 200: { description: "Score" } } } },
      "/api/cep/{cep}": { get: { summary: "CEP multi-fonte", parameters: [{ name: "cep", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "CEP" } } } },
      "/api/cnpj/{cnpj}": { get: { summary: "CNPJ completo 3 fontes", parameters: [{ name: "cnpj", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "CNPJ" } } } },
      "/api/bin/{bin}": { get: { summary: "Metadados publicos BIN (6-8d)", parameters: [{ name: "bin", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "BIN" } } } },
      "/api/bins": { get: { summary: "Catalogo BR de BINs", responses: { 200: { description: "Lista BIN" } } } },
      "/api/security/luhn": { get: { summary: "Luhn academico", responses: { 200: { description: "Luhn" } } } },
      "/api/security/flow": { post: { summary: "Fluxo consistencia BIN + Luhn (403 em live/cvv)", responses: { 200: { description: "Relatorio" } } } },
      "/api/bancos": { get: { summary: "Bancos COMPE/ISPB", responses: { 200: { description: "Bancos" } } } },
      "/api/bancos/{codigo}": { get: { summary: "Banco por codigo COMPE", parameters: [{ name: "codigo", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Banco" } } } },
      "/api/dns/{dominio}": { get: { summary: "DNS, Registro.br RDAP e TLS", parameters: [{ name: "dominio", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "DNS" } } } },
      "/api/ip/{ip}": { get: { summary: "IP publico/privado, ASN, RDAP e PTR", parameters: [{ name: "ip", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "IP" } } } },
      "/api/cambio": { get: { summary: "Cotacoes USD, EUR, GBP, BTC", responses: { 200: { description: "Cambio" } } } },
      "/api/taxas": { get: { summary: "Taxas SELIC, CDI, IPCA", responses: { 200: { description: "Taxas" } } } },
      "/api/ncm": { get: { summary: "NCM fiscal", responses: { 200: { description: "NCM" } } } },
      "/api/fipe/marcas/{tipo}": { get: { summary: "Marcas FIPE", parameters: [{ name: "tipo", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Marcas" } } } },
      "/api/fipe/veiculos/{tipo}/{marca}": { get: { summary: "Modelos FIPE por marca", parameters: [{ name: "tipo", in: "path", required: true, schema: { type: "string" } }, { name: "marca", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Veiculos" } } } },
      "/api/fipe/preco/{codigo}": { get: { summary: "Preco FIPE", parameters: [{ name: "codigo", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Preco" } } } },
      "/api/ddd/{ddd}": { get: { summary: "DDD e cidades", parameters: [{ name: "ddd", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "DDD" } } } },
      "/api/feriados/{ano}": { get: { summary: "Feriados nacionais", parameters: [{ name: "ano", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Feriados" } } } },
      "/api/uf/{sigla}": { get: { summary: "UF e municipios IBGE", parameters: [{ name: "sigla", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "UF" } } } },
      "/api/wiki": { get: { summary: "Wikipedia PT (compatibilidade)", responses: { 200: { description: "Wiki" } } } },
      "/api/fotos": { get: { summary: "Fotos abertas (compatibilidade)", responses: { 200: { description: "Fotos" } } } },
      "/api/fontes": { get: { summary: "Saude das fontes externas", responses: { 200: { description: "Fontes" } } } },
      "/api/registros": { get: { summary: "Guias de conformidade e TI", responses: { 200: { description: "Lista" } } }, post: { summary: "Novo guia", responses: { 201: { description: "Criado" } } } },
      "/api/registros/{id}": { delete: { summary: "Remove guia", parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }], responses: { 200: { description: "Removido" } } } },
      "/api/stats": { get: { summary: "Metricas e hit-rate", responses: { 200: { description: "Stats" } } } },
      "/api/docs": { get: { summary: "OpenAPI 3.0.3", responses: { 200: { description: "JSON" } } } },
    },
  };
}
