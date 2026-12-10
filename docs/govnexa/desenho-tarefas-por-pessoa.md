# Desenho: tarefas por pessoa (GovNexa)

Estado: **desenho para aprovação**, com as correções da revisão independente de 10/12/2026. Este documento não tem código. As referências `arquivo:linha` foram conferidas na `main` em 10/12/2026.

## 1. Situação atual (verificada)
- **Responsável é texto livre.** As colunas são `etapa_cronograma.responsavel` e `unidade`, esta usada como área (db/d1/prefeitura/0009_cronograma_na_tela.sql:27-28). Cada troca fica gravada em `troca_responsavel`, que não pode ser alterada (0009:100-126). Ela também guarda só texto.
- **Envolvidos e recursos por tarefa** ficam em `tarefa_envolvido` e `tarefa_recurso` (db/d1/prefeitura/0012_envolvidos_recursos_tarefa.sql). As duas usam remoção lógica. Aviso da própria 0012: **reconstruir `etapa_cronograma` quebra os gatilhos.** A 0013 só pode usar `ALTER TABLE ADD COLUMN`.
- **Usuários e perfis ficam no banco central** (db/d1/central/0001_central.sql:5-11). Os perfis são admin/gestor/editor/leitura e existe só `cargo` em texto. **"Área do gestor" não existe**: não há área nem chefia em nenhum lugar.
- **Permissões:** a tabela fixa está em src/lib/usuarios/index.ts:5-10. Editar cronograma exige `editar_projeto` (src/lib/cronograma/edicao.ts:25-29). A ordem de conferência das gravações está em src/lib/cronograma/http.ts:26-41: origem, perfil, formato, limite e tamanho.
- **Painel Responsáveis:** pede só `ver`, então **até o perfil Leitura vê dados por pessoa** (src/pages/plataforma/gestao-responsaveis/index.astro:16-20). O cálculo de dias "na mão" está em src/lib/cronograma/responsaveis.ts e painel-responsaveis.ts.
- **Documentos:** a chave do R2 é gerada no servidor, no formato `prefeitura/projeto/id` (src/lib/documentos/servico.ts:57). As regras de tipo e tamanho (25 MB, assinatura do conteúdo) estão em src/lib/documentos/regras.ts:3-55.
- **E-mail:** `enviarEmail` exige o `Request` para o modo simulado (src/lib/login/email.ts:6-7, base.ts:11). Por isso não serve para o cron como está.
- **Limite de ações:** 30 por minuto por prefeitura + pessoa (src/lib/seguranca/limite.ts:7-24).
- **Agendamento e macroetapa:** o worker só tem `fetch` (worker/entrypoint.ts:3-16) e o wrangler.jsonc não tem `triggers`. A mudança de macroetapa passa por `moverProjeto` (src/lib/carteira/mover.ts:82-100). O tipo de obra já existe em `projeto.tipo` (0001_carteira.sql:14).

## 2. Modelo de dados: migração `db/d1/prefeitura/0013_tarefas_por_pessoa.sql`
Regras gerais:
- A migração **só acrescenta**.
- `prefeitura_id` entra em toda chave. Tabelas novas usam chave estrangeira composta.
- Nas colunas acrescentadas a tabelas existentes (`etapa_cronograma`, `troca_responsavel`) **não há `REFERENCES`** (o SQLite não aceita composta em `ADD COLUMN`). Gatilhos `BEFORE INSERT` e `BEFORE UPDATE OF area_id` conferem `area_equipe` ativa da mesma prefeitura; `BEFORE INSERT` e `BEFORE UPDATE OF ligacao_id` conferem `ligacao_nome` da mesma prefeitura e vigente. `responsavel_usuario_id`, `de_usuario_id` e `para_usuario_id` são conferidos pelo código (o usuário está no central); o banco só barra texto vazio ou maior que 64 caracteres. Gatilho novo em `etapa_cronograma` usa sempre `UPDATE OF <coluna>`, para não interferir nos gatilhos da 0009 e da 0012.
- Remoção é lógica e o histórico não pode ser alterado, como na 0012.
- O **banco central não muda**.
- O usuário entra como `usuario_id` (texto), sem chave estrangeira entre bancos. A cada gravação o código confere no central que ele existe, está `ativo=1` e tem `prefeitura_id` igual ao da sessão. **As tabelas novas guardam só `usuario_id`; nenhuma coluna nova guarda e-mail.** As colunas antigas de autoria (`registrado_por`, `criado_por`, `enviado_por`, `evento_sistema.autor`) continuam com e-mail, fora deste pacote.

Mudanças:
- `etapa_cronograma` + `responsavel_usuario_id`, `area_id`, `ligacao_id`. A área é gravada na atribuição, para o histórico não mudar se a pessoa trocar de área. O texto antigo `responsavel`/`unidade` **continua lá e visível**. Índice parcial `(prefeitura_id, responsavel_usuario_id) WHERE removida_em IS NULL AND fim_real IS NULL`.
- `troca_responsavel` + `de_usuario_id`, `para_usuario_id`. O nome continua sendo gravado em `para_responsavel`, como foto do momento.
- `area_equipe (prefeitura_id, id, nome, ativa)`: unidade organizacional, **sem relação** com `catalogo(tipo='area')` e `projeto.area`, que são a área temática da obra.
- `membro_area (prefeitura_id, id, usuario_id, area_id, desde, definido_por, ate, encerrado_por)` e `chefia_area (prefeitura_id, id, area_id, usuario_id, desde, definido_por, ate, encerrado_por)`, chave `(prefeitura_id, id)` e chave estrangeira composta para `area_equipe`. Índices únicos parciais com `WHERE ate IS NULL`: uma área vigente por pessoa em `membro_area`; `(prefeitura_id, area_id, usuario_id)` em `chefia_area` (um gestor pode chefiar várias). Vigente = `ate IS NULL`. Só `ate` e `encerrado_por` passam de nulo para preenchido; sem `DELETE`.
- Visibilidade: tarefa aberta segue a área **atual** do responsável; sem responsável, segue `etapa_cronograma.area_id`; concluída segue o `area_id` gravado. Pessoa sem área só aparece para o admin, em "sem área".
- `ligacao_nome (prefeitura_id, id, chave_nome, tipo 'pessoa'|'area', alvo_id, ligado_por, ligado_em, desfeito_em, desfeito_por)`, chave `(prefeitura_id, id)`; único parcial `(prefeitura_id, tipo, chave_nome) WHERE desfeito_em IS NULL`. Só `desfeito_em`/`desfeito_por` passam de nulo para preenchido; sem `DELETE`. A chave usa a mesma normalização de `chaveNome` (responsaveis.ts:15).
- `tarefa_evento`: `prefeitura_id`, `cronograma_id`, `tarefa_id`, `tipo` (iniciada, concluida, reaberta, comentario, ligada, desligada), `texto` até 2000, `fim_previsto_no_momento`, `autor_usuario_id`, `em`. Chave estrangeira composta, gatilho de "tarefa ativa do cronograma", sem `UPDATE`/`DELETE` (como na 0012). Tetos por tarefa: 500 eventos, dos quais 200 comentários.
- `tarefa_anexo`: colunas de `documento` + `tarefa_id`, `cronograma_id`. Chave R2 `tarefas-anexo/{prefeitura}/{uuid}`, fora do formato `prefeitura/projeto/id`. Remoção lógica. Tetos por tarefa: 30 anexos ativos e 300 no total.
- `modelo_cronograma (id, tipo_obra, nome, ativo)` e `modelo_tarefa (modelo_id, ordem, fase, nome, duracao_prevista, area_id, macroetapa)`.
- `aviso_email`: `usuario_id`, `tipo` (nova, prazo, atrasada, macroetapa, resumo), `tarefa_id`/`projeto_id`, `chave_unica` UNIQUE (usuário+tipo+alvo+dia), `estado` (pendente, simulado, enviado, falhou, descartado), `tentativas`, datas. Guardado por no máximo 90 dias.
- Concorrência: iniciar, concluir, reabrir, atribuir, ligar e desligar somam 1 em `cronograma.revisao` no mesmo lote (ligar/desligar somam em cada cronograma afetado), e o lote confere a revisão (padrão de `repositorio/d1.ts:373`). Comentário e anexo **não** somam.
- Atribuições, ações da pessoa e avisos de tarefa exigem cronograma com `projeto_id` e `editado_na_tela = 1`. Ao atribuir, ligar um nome ou agir sobre a tarefa, marque o cronograma com `editado_na_tela = 1` no mesmo lote, antes da gravação da tarefa ou do registro da ação. Tarefas sem obra seguem com os campos de texto e aparecem como "sem obra" na conferência.
- Definições do esquema (L0): `tarefa_evento`, `tarefa_anexo` e `aviso_email` têm `id` TEXT (UUID gerado no servidor), chave `(prefeitura_id, id)`.
- `tarefa_anexo` usa `enviado_por_usuario_id` e `removido_por_usuario_id` no lugar das colunas de e-mail de `documento`; mantém `projeto_id`, e um gatilho exige que seja igual ao `projeto_id` (não nulo) do cronograma da tarefa.
- `aviso_email` tem `criado_em` (obrigatório) e `processado_em` (preenchido ao sair de `pendente`). Não usa remoção lógica: `DELETE` físico só é aceito para linha com `criado_em` há mais de 90 dias (gatilho).

## 3. Matriz de permissões
Ações novas em `usuarios/index.ts`: `atualizar_propria_tarefa`, `gerir_tarefas`, `ver_painel_pessoas`, `gerir_modelos`. A regra "é minha?" é sempre `responsavel_usuario_id = sessão.usuario.id`.

| Ação / rota | Admin | Gestor | Editor | Leitura |
|---|---|---|---|---|
| Ver obra e cronograma (como hoje) | sim | sim | sim | sim |
| `GET /plataforma/minhas-tarefas/` | sim | sim | sim | sim* |
| Iniciar, concluir, comentar, anexar: `POST /plataforma/tarefa/acao` e `/tarefa/anexo` | todas | todas | só as dele | só as dele* |
| Reabrir tarefa concluída (motivo obrigatório) | sim | sim | não | não |
| Baixar anexo `GET /plataforma/tarefa/anexo/[id]` | sim | sim | se vê a obra | se vê a obra |
| Atribuir responsável (editor do cronograma) | sim | sim | sim (como hoje) | não |
| Conferência de nomes `/plataforma/gestao-responsaveis/conferencia/` | sim | sim | não | não |
| Áreas e gestores `/plataforma/areas/` | sim | não | não | não |
| Modelos `/plataforma/modelos-cronograma/` | sim | não | não | não |
| Painel da chefia, números por pessoa | tudo | áreas dele | só os dele | só os dele |
| Avisos simulados `/plataforma/avisos/` | sim | não | não | não |

\* **SUPOSIÇÃO:** quem tem perfil Leitura e é responsável atualiza só a própria tarefa (iniciar, concluir, comentar, anexar) e nada mais.

Usuário desativado não entra no sistema, não recebe aviso e não pode ser escolhido como responsável. As tarefas dele aparecem como "responsável inativo" no painel e na conferência.

**Chefia efetiva** = `perfil='gestor'` E `ativo=1` E `prefeitura_id` igual ao da sessão E linha vigente em `chefia_area`, calculada **a cada pedido** (nunca em cache nem na sessão). Gestor sem chefia vê só as próprias tarefas. Usuário movido para outra prefeitura conta como inativo.

**Posse da tarefa dentro do UPDATE.** O cache de 30 s do middleware (src/middleware.ts:14-24) nunca decide permissão: `UPDATE etapa_cronograma ... WHERE prefeitura_id=? AND id=? AND removida_em IS NULL AND responsavel_usuario_id=?` com o id da sessão (gestor e admin: sem a condição de posse, conforme a matriz). `changes()=0` responde 404/409. "Minhas tarefas" envia a revisão de cada cronograma.

**O editor do cronograma não contorna a regra** (hoje `inicio_real`/`fim_real` são editáveis, planejar.ts:9):
- `trocar_responsavel` e `incluir_tarefa` aceitam `para_usuario_id` conferido no central. Troca só por texto **zera** `responsavel_usuario_id` e `area_id` no mesmo lote.
- Mudança de `inicio_real`/`fim_real` pelo editor grava `tarefa_evento` no mesmo lote. Limpar `fim_real` exige gestor/admin e motivo, como "reabrir" (pergunta 7).

**`ver_painel_pessoas` vale para todas as telas com números por pessoa**, já no lote L1: painel Responsáveis e seu CSV, `projetos-parado` (bloco por responsável, src/components/cronograma/Parado.astro:20-40), aba Tarefas do cronograma (TarefasResponsaveis.astro:70-83), Sala de guerra, CSV de recursos e a coluna autor do Histórico quando vier de tarefa. Sem a ação, aparecem só totais por obra ou área. Listas por responsável saem em ordem alfabética, nunca por dias.

**Rotas novas** (`/tarefa/acao`, `/tarefa/anexo`) não usam `lerPedido` (exige `editar_projeto`). Mesma ordem, antes de ler o corpo: `mesmaOrigem`, ação permitida, formato, `LIMITE_API`, `content-length` (16 KB na ação; 25 MB + margem no anexo). Parâmetro `pessoa` na URL é conferido contra o que a sessão pode ver (fora disso, lista vazia); Editor e Leitura têm o parâmetro ignorado.

## 4. As 6 entregas (fluxo e telas)
1. **Responsável cadastrado.**
   - Na tela da obra, o campo vira um seletor só de usuários ativos da prefeitura, com o texto antigo mostrado ao lado enquanto não estiver ligado.
   - Na conferência, cada nome livre distinto aparece com o número de tarefas e uma sugestão por nome parecido. Quem liga é o gestor ou o admin.
   - A conferência mostra as tarefas de cada nome e permite ligar por tarefa ou todas. Ao confirmar, preenche `responsavel_usuario_id` e `ligacao_id` nas tarefas abertas sem ligação, registra `ligada` e mantém o texto.
   - A ligação **não** se aplica sozinha a tarefas futuras nem a cargas de planilha.
   - Gestor vê só nomes e contagens das tarefas da área que chefia; admin vê tudo.
   - Nomes de tarefas sem área (texto antigo) aparecem só para o admin, que liga primeiro a `unidade` à área; depois o gestor daquela área passa a vê-las.
   - Ao preencher o usuário, grava também a `area_id` vigente da pessoa, e só em tarefas de cronograma com `projeto_id`.
   - Desfazer zera o usuário só nas tarefas abertas daquela ligação e ainda não reatribuídas, grava `desligada` e soma a revisão.
2. **Modelos por tipo de obra.**
   - O admin mantém os modelos.
   - Em "Novo cronograma", `criarCronograma` (hoje cria só o cronograma vazio, repositorio/d1.ts:428-439) passa a receber as tarefas do modelo e gravá-las **no mesmo lote** (até 200, pelo mesmo `validarTarefa`). O modelo é lido no servidor pelo id da prefeitura, nunca vem do corpo.
   - Datas são calculadas pelas durações a partir de uma data de início informada. Responsável fica vazio ou recebe a área padrão.
3. **Minhas tarefas.**
   - Três blocos: Atrasadas (fim previsto antes de hoje e aberta), Desta semana e Próximas (até 30 dias).
   - Cada linha mostra a obra, a fase e o link para o cronograma.
   - Gestor e admin têm um filtro "pessoa", limitado ao que podem ver.
4. **Ações da pessoa.**
   - Iniciar grava o `inicio_real`. Concluir grava o `fim_real` (sem início, grava os dois). Data: hoje ou até 30 dias atrás, nunca no futuro, e `fim_real >= inicio_real`. Iniciar tarefa iniciada ou concluir concluída responde 409.
   - Comentário de até 2000 caracteres. Comprovante pela mesma validação dos documentos.
   - Tudo entra em `tarefa_evento`. No Histórico (`evento_sistema`, visível a todos) o comentário entra só como "comentário registrado" com o id, sem o texto.
   - Comprovante **não** gera `tarefa_evento` (o CHECK da 0013 não tem esse tipo): o registro é a própria `tarefa_anexo` (quem, quando, remoção), mais uma linha no Histórico sem o nome do arquivo.
   - Concluir **não exige** comprovante no começo (ver pergunta 3).
5. **E-mail.**
   - Aviso na hora: tarefa nova ou troca para a pessoa, e mudança de macroetapa da obra para os responsáveis das tarefas abertas daquela obra.
   - O gancho da macroetapa fica depois do `ok` de `moverProjeto`, via `waitUntil`.
   - Resumo diário: atrasadas e prazo em até 3 dias, **um e-mail por pessoa por dia**.
   - O link leva sempre a `/plataforma/minhas-tarefas/`, sem token de entrada.
6. **Painel da chefia.** Evolui o painel Responsáveis:
   - Por pessoa e por área: abertas, atrasadas, concluídas no prazo (`fim_real <= fim_previsto_no_momento`, guardado no evento), fora do prazo e dias parados. Dias parados contam desde o último evento de estado ou troca; o último comentário aparece à parte.
   - Cada número abre a lista de tarefas com a obra e a soma de `tarefa_recurso`, estimado e utilizado.
   - O CSV atual continua (`gestao-responsaveis/csv.ts`).

Para depois (fora deste desenho):
- **Tempo por macroetapa:** cálculo sobre `evento_projeto.de/para/em`, que já existe. Entraria numa aba do painel da entrega 6.
- **Excel:** sairia da mesma função de dados do CSV. Exige conferir a biblioteca antes de adotar.

## 5. Anexos
- As regras de `documentos/regras.ts` (tipos, 25 MB, assinatura) são reaproveitadas sem cópia.
- A chave é gerada no servidor e o download passa por uma rota com permissão. Nunca há URL pública do R2.
- Download com `Content-Disposition: attachment` e `nomeSeguro`.
- Remoção lógica só por quem enviou (`usuario_id`), gestor da área ou admin.
- Download busca por `(prefeitura_id, id)` e usa a `chave_r2` do banco, com `nosniff` e `no-store`.
- Limite por hora soma `documento` e `tarefa_anexo` (30, `LIMITE_ENVIOS_POR_HORA`), com teto total de anexos ativos por pessoa. Falha no registro apaga o objeto do R2.

## 6. Isolamento por prefeitura
- `prefeitura_id` vem sempre da sessão, nunca do corpo do pedido.
- A tarefa é buscada por `(prefeitura_id, id)`.
- O usuário escolhido é conferido no central com `prefeitura_id` igual ao da sessão.
- O `tarefa_id` vai no corpo JSON, não na URL, porque contém `#`. Ele passa pela regra `ID_TAREFA` (edicao.ts:14).

## 7. E-mail: primeiro simulado, depois real
- **Fase A (sem mexer no wrangler):** os avisos são gravados em `aviso_email` com estado `simulado`, e a tela `/plataforma/avisos/` (admin) mostra o que seria enviado. O resumo diário sai por um botão "gerar resumo de hoje" (só admin).
- **Nova função `enviarAviso(env, aviso)`, que não depende de `Request`:**
  - Escapa o HTML de todo texto vindo de tarefa.
  - Remove quebras de linha do assunto.
  - O conteúdo é mínimo: nome da tarefa, obra e prazo. Sem valores.
- **Conferido na hora do envio:** usuário ativo e da mesma prefeitura; tarefa aberta, ativa e com o mesmo responsável. Senão o aviso vira `descartado`.
- Link absoluto montado com `ORIGEM_PUBLICA`, nunca com o Host do pedido. Gancho de macroetapa só para cronograma com `projeto_id`. Tetos de destinatários por mudança e de e-mails por prefeitura por dia.
- **Decisões da fase A (L5, 10/12/2026):**
  - Há um aviso por pessoa, alvo e dia: a **2ª mudança de etapa da mesma obra no mesmo dia não gera aviso**.
  - **Ligar um nome na conferência não gera aviso**, porque não é tarefa nova nem troca de responsável.
  - Tetos: 10 avisos imediatos por pessoa por dia (o excesso entra no resumo), 50 destinatários por mudança e 500 avisos por prefeitura por dia. O corte é registrado só como contagem.
  - A conferência da hora do envio vale para os avisos do dia; os de dias anteriores aparecem só com tipo, pessoa e data.
- **Fase B (exige autorização expressa do dono)**, mudança exata no `wrangler.jsonc`:
  - acrescentar `"triggers": { "crons": ["0 10 * * 1-5"] }`, que é 7h de Brasília em dias úteis;
  - acrescentar em `vars`: `"AVISOS_EMAIL_MODO": "simulado"`. Trocar para `"real"` é um segundo passo, também autorizado.
  - No código, `worker/entrypoint.ts` ganha `scheduled()`. Percorre as prefeituras ativas; só usa `binding_d1` que case `^DB_PREFEITURA_\d{7}$`, com `id` = código IBGE (como usuarios/index.ts:27) e presente no `env`. No máximo 3 tentativas.
  - O teste `tests/seguranca/rate-limit.test.ts` que confere as `vars` precisa aceitar `AVISOS_EMAIL_MODO`.
  - O binding `EMAIL` já existe. Nenhum segredo novo.

## 8. Riscos pelos 9 vetores e LGPD
1. **XSS:** comentário e nome do anexo só como texto (escape do Astro, nunca `set:html`; no navegador `textContent`, nunca `innerHTML`). Escape próprio no e-mail e proteção contra fórmula no CSV (como log/visoes.ts:137-138).
2. **Rotas expostas:** tudo fica sob `/plataforma/*`, já coberto pelo `run_worker_first`. O cron não tem rota HTTP. A tela de avisos é só do admin.
3. **Chaves:** nenhum segredo novo. Chave do R2 gerada no servidor.
4. **Banco aberto:** D1 e R2 só pelos bindings. Sem listagem pública.
5. **SQL injection:** sempre `bind`. Listas `IN` com marcadores gerados e teto de 200.
6. **Limite de login:** inalterado. O e-mail não carrega link de entrada.
7. **Prompt injection:** não há IA neste pacote. Se um dia houver, comentários entram como dado e não como instrução.
8. **Pacotes inventados:** nenhuma dependência nova.
9. **Rate limiting:** `LIMITE_API` em toda gravação e anexo. Teto de e-mails por pessoa: 1 resumo por dia e até 10 avisos imediatos por dia, com o excesso entrando no resumo.
   Risco residual: as rotas GET de painel e CSV não têm limite (exigem login).

LGPD (o painel mede desempenho de servidores):
- Finalidade declarada na tela: acompanhar obras, não avaliar pessoas.
- Números por pessoa só para gestor (na área dele), admin e a própria pessoa. O perfil Leitura **perde** a visão por pessoa que tem hoje.
- Sem ranking. Dias parados aparecem com o contexto (dependência, comentário).
- Geração de CSV por pessoa entra no Histórico só como "gerado por <usuario_id>, filtros X", sem conteúdo.
- As tabelas novas não guardam e-mail (as colunas antigas de autoria continuam como estão).

## 9. Casos de teste (mínimos)
- Editor ou Leitura tenta iniciar ou concluir a tarefa de outra pessoa: 403, e nada muda.
- `tarefa_id` de outra prefeitura, ou usuário de outra prefeitura escolhido como responsável: 404/400.
- Usuário desativado: some do seletor e não recebe aviso. Ligação com ele é recusada. A tarefa dele aparece como "inativo".
- Gestor de uma área não vê no painel os números de outra área.
- Concluir com data futura, data mais de 30 dias para trás ou revisão velha: 400 ou 409.
- Anexo com extensão trocada, acima de 25 MB ou o 31º anexo: recusado.
- Comentário com `<script>` aparece como texto na tela. Nome de tarefa ou obra com `<script>` e quebra de linha: escapado no corpo do e-mail e removido do assunto.
- Resumo gerado 2 vezes no mesmo dia: um e-mail só (`chave_unica`).
- Macroetapa muda: só os responsáveis com tarefa aberta daquela obra recebem.
- Conferência: o texto antigo continua visível. Desfazer não apaga o histórico.
- 31ª ação no minuto: 429.
- A migração 0013 aplicada sobre uma cópia do banco: as contagens de tarefas, trocas, envolvidos e recursos não mudam.
- Depois da 0013, UPDATE de `nome` e `fim_real` e a troca por texto continuam funcionando, e os gatilhos da 0009/0012 continuam disparando.
- Leitura responsável tenta reabrir, atribuir ou agir em tarefa alheia: 403/404. Tarefa reatribuída entre abrir a tela e concluir: recusada.
- Troca só por texto zera o usuário e a pessoa antiga não conclui. Editor muda `fim_real`: grava evento.
- Gestor rebaixado, sem chefia ou com duas áreas vê exatamente o esperado. `?pessoa=` de outra área ou prefeitura: vazio.
- Perfil Leitura em `projetos-parado`, aba Tarefas, Sala de guerra e CSV: sem números por pessoa.
- 31º envio somando documentos e anexos: 429. Falha do banco após enviar ao R2: objeto apagado.
- Desfazer ligação afeta só aquela ligação. Aviso de usuário desativado, movido ou de tarefa reatribuída: `descartado`. Binding inválido: ignorado. Evento acima do teto: recusado.

## 10. Ordem de implementação

| Lote | Conteúdo | Dias |
|---|---|---|
| L0 | Migração 0013 + checagem só leitura (`checagens/0013-pre.sql`) + testes da migração | 1 |
| L1 | Restrição dos números por pessoa, áreas mínimas, seletor de responsável, editor e conferência de nomes (entrega 1) | 4 |
| L2 | Minhas tarefas + iniciar/concluir/comentar + anexos (entregas 3 e 4) | 3,5 |
| L3 | Painel da chefia por pessoa e área (entrega 6) | 2 |
| L4 | Modelos por tipo de obra (entrega 2) | 2 |
| L5 | Avisos simulados: fila, tela, gatilhos e resumo manual (entrega 5, fase A) | 2 |
| L6 | Cron + envio real, **só com autorização do dono** (entrega 5, fase B) | 1 |

Total aproximado: **15,5 dias**. Os lotes saem nesta ordem. Todos são classe C (migração, permissões, e-mail), com revisão independente.

## 11. Perguntas ao dono (cada uma com o padrão recomendado)
1. **Cada pessoa pertence a uma única área?** Recomendo: sim, uma área por pessoa. Um gestor pode chefiar mais de uma.
2. **Tirar dos perfis Editor e Leitura a visão por pessoa que eles têm hoje** (painel Responsáveis, Projetos parados, aba Tarefas, Sala de guerra e CSV)? Recomendo: sim. Eles continuam vendo os totais por obra.
3. **Concluir exige comprovante?** Recomendo: opcional no começo. Depois, o modelo pode marcar "exige comprovante" por tarefa.
4. **Horário do resumo:** recomendo 7h, em dias úteis. Avisos imediatos só para "tarefa nova" e "mudança de macroetapa".
5. **Leitura responsável (suposição da seção 3):** confirmar que pode atualizar só as próprias tarefas. Recomendo: sim.
6. **Quem mantém os modelos de cronograma:** recomendo só o admin.
7. **Reabrir tarefa pelo editor do cronograma passa a exigir gestor ou admin e motivo?** Hoje qualquer Editor pode. Recomendo: sim.
