# Desenho: uma contratação ligada a vários projetos (migração 0015)

Faixa C (migração e permissão). Desenho curto escrito em 30/12/2026.

## Problema
`contratacao.projeto_id` liga uma licitação a um único projeto. Há casos em que uma licitação atende vários projetos: um pregão de material atende várias unidades de um mesmo programa; uma pré-qualificação atende todos os projetos de um mesmo tipo de obra. Quem pergunta pelo projeto (na ficha ou no WhatsApp) precisa ver a licitação ligada.

## Decisões
1. Uma linha por par (contratação, projeto) na tabela nova `contratacao_projeto`. O campo `grupo` só serve para exibir ("31 lotes"); nunca para ligar, porque é texto editável sem chave estrangeira.
2. `contratacao.projeto_id` continua sendo o projeto principal; a leitura une os dois, sem repetir.
3. `listar()` nunca faz junção com a tabela nova: painel, somas e exportação seguem com uma linha por contratação. As ligações vêm em consulta separada.
4. Remoção só lógica; religar é limpar a remoção. Sem tela de edição nem rota nova nesta entrega (a carga é por SQL).
5. Dados reais fora do repositório: a migração não leva sementes.

## Migração
`db/d1/prefeitura/0015_contratacao_projeto.sql`: tabela com chave (prefeitura, contratação, projeto), chaves estrangeiras compostas, índice por projeto, e gatilhos que recusam contratação removida, ligação repetida, mais de 100 projetos por contratação, mudança de chave e `DELETE`.

## WhatsApp
- A contratação fica visível se algum dos projetos ligados for visível ao contato; na saída, a lista de projetos é cortada aos visíveis.
- Ao perguntar por um projeto, a resposta ganha o bloco "Licitações ligadas" com nome ou grupo, quantidade e classe. Nunca leva valor, empresa, "quem" nem texto livre.
- "Licitação do <projeto>" e "licitações do <projeto>" respondem pelo projeto, por palavras inteiras; "licitações do mês" segue o resumo.
- Projeto fora da permissão responde como "não encontrado".

## Telas e exportação
Ficha do projeto: grupo recolhido com o resumo das classes. Contratação: "Atende N projetos". Exportação: coluna "Projeto" com os códigos separados por `; `, mesmas linhas.

## Segurança (9 vetores)
Todas as consultas usam parâmetros; `prefeitura_id` vem da sessão nos dois lados da subconsulta e as chaves compostas impedem ligar prefeituras diferentes. O risco principal é a permissão, por isso o corte da lista de projetos. Sem `set:html` novo; o escape de fórmula do CSV é mantido. Nome e grupo passam por `limparNome`.

## Publicação
Migração 0015 em produção antes do código (só acrescenta); depois publicar, carregar as ligações e conferir.
