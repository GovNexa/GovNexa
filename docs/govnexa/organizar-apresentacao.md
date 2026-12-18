# O que organizar na apresentação do GovNexa

Levantamento de 18/12/2026, feito sobre a versão da `main` (10/12/2026) e o manual funcional (`docs/manual/`). Nada aqui foi alterado no sistema: são propostas para o dono decidir. A coluna **Faixa** segue a regra de eficiência do `CLAUDE.md` (A = tela e texto; B = regra de negócio; C = segurança).

## 1. Prioridade alta: o que o prefeito vê

| # | O que encontrei | Proposta | Faixa |
|---|---|---|:-:|
| 1 | A tela inicial do prefeito (**Projetos prioritários**) e a **Mapa e painel** não têm modo apresentação. Só o Painel da equipe e o mapa têm tela cheia. Numa reunião com TV, a tela que o prefeito usa é justamente a que não se apresenta. | Levar o mesmo modo apresentação do Painel da equipe (botão no cabeçalho, Esc para sair, tipografia maior, sem rolagem em 1280×720 e 1366×768) para Projetos prioritários e Mapa e painel. | A |
| 2 | Existem quatro "painéis" com nomes parecidos: Projetos prioritários (prefeito), Mapa e painel, Painel da equipe e Projetos · Início. Quem chega não sabe qual abrir. | Dar um nome que diga para quem é cada um: "Visão do prefeito", "Mapa das obras", "Painel da equipe" e "Resumo por macroetapa". Os endereços não mudam. | A |
| 3 | A faixa no alto de **toda** tela diz "Dados de exemplo nos módulos demonstrativos, salas, reuniões, WhatsApp e mapa por bairro", também em produção. O mapa por bairro já usa a tabela real desde 19/11, e o aviso aparece em telas com dados reais, o que tira a confiança no número. | Mostrar o aviso só nas telas demonstrativas (selo na própria tela) e tirar "mapa por bairro" do texto. | A |

## 2. Menu: separar o real do demonstrativo

| # | O que encontrei | Proposta | Faixa |
|---|---|---|:-:|
| 4 | A área **Licitações** do menu tem cerca de 25 telas do protótipo antigo (Operação, Planejamento, Preços, Automação, Mercado, Cadastros), mais Licitação em detalhe e Prazos, todas demonstrativas. A gestão real das licitações (E12) fica na Visão gerencial. | Esconder as telas de protótipo do menu (os endereços continuam para quem quiser ver) ou agrupá-las em "Em demonstração", recolhido. | A |
| 5 | Telas demonstrativas misturadas com reais em outras áreas: Reunião semanal, Sala de guerra e Processos no SEI (Governança); Captação › Projetos (Convênios); Relatórios, Perfil e Configurações (Conta). | Selo "Demonstração" no item do menu e no título da tela. | A |
| 6 | A **Governança da execução** tem 14 itens seguidos. | Subgrupos: *Acompanhar* (Painel da equipe, Minhas tarefas, Responsáveis, Onde está parado); *Cronogramas* (Cronogramas, Modelos); *Qualidade* (Inconsistências, Pendências de etapa, Histórico, Alertas); *Em demonstração* (Reunião, Sala de guerra, SEI). | A |
| 7 | As telas de protótipo mostram o botão **Novo registro**, que só avisa "protótipo: nada é gravado". | Esconder o botão nas telas demonstrativas. | A |

## 3. Regras que aparecem diferentes em telas diferentes

| # | O que encontrei | Proposta | Faixa |
|---|---|---|:-:|
| 8 | "Convênio em risco" tem duas regras com prazos diferentes: a da Visão Convênios e Painel da equipe, e a da guia Alertas da captação (manual 2.7). | Uma regra só, usada nas três telas e no WhatsApp. | B |
| 9 | Duas noções de prioridade: a marca **Prioritário** (E1, usada na tela do prefeito) e a prioridade **Muito Alta/Alta** (usada na permissão do WhatsApp). | Decidir qual vale para "só prioritários" em todo o sistema, antes do agente do WhatsApp. | B |
| 10 | O ritmo do cronograma ainda é calculado em faixas de cor (verde, amarelo e vermelho) no código, embora a tela mostre texto (E19). | Conferir que nenhuma tela ou CSV mostra a cor; deixar só o texto. | A |

## 4. Pendências já conhecidas que afetam a apresentação

- **Tempo por macroetapa** (#82) e **telas sem rolagem horizontal** (#84) estão na `main`, mas não foram publicados.
- **Exportação em Excel** (#83) está com o PR aberto desde 10/12.
- Seis testes de tela falham só no Safari por causa da forma como foram escritos (impressão em PDF, Tab do teclado e mapa por área). Isso não afeta o sistema, mas deixa a bateria vermelha.
- Os tipos de documento além de DFD, ETP e TR nascem desativados e não há tela para ativá-los (manual 2.2).

## 5. Ordem sugerida

1. Itens 1, 3, 4, 5 e 7 num lote só (faixa A), com a conferência em TV 1280×720, 1366×768, Full HD e 4K, e no celular.
2. Itens 2 e 6, depois que o dono aprovar os nomes.
3. Itens 8 e 9 antes de começar o agente do WhatsApp, porque mudam as respostas do banco de perguntas (`docs/whatsapp/banco-perguntas.md`).
