# Plano V2 — Studio de Projetos Colaborativos, Branches GitHub & Hierarquia Organizacional

> **Versão:** `V2.0 Fechada` (100% das decisões `D1–D10`, `P1-A–P7-A` e todas as 15 correções arquiteturais e de segurança aplicadas)  
> **Checklist Executável:** [task.md](file:///home/stangorlini/.gemini/antigravity/brain/0c83effa-1b4c-41c1-92dd-64c0991d01bf/task.md)  
> **Preview Interativo 100% V2:** [studio_lifecycle_preview.html](file:///home/stangorlini/.gemini/antigravity/brain/0c83effa-1b4c-41c1-92dd-64c0991d01bf/studio_lifecycle_preview.html)

---

## Changelog V1 → V2 (Resumo das Correções Aplicadas)

| Grupo | Item Corrigido na V2 | Solução Aplicada |
|---|---|---|
| **Banco & RLS** | **1.1 Zero UUID Hardcoded + `ON DELETE`** | `owner_user_id REFERENCES auth.users(id) ON DELETE SET NULL`; backfill dinâmico (`created_by` válido → 1º admin → 1º membro → `NULL`); proteção na exclusão de conta (`deleteAurtisticProfile`) + sucessão automática auditada por trigger se removido direto no `auth.users`. |
| **Banco & RLS** | **1.2 Sincronia `org_role` via Trigger** | Triggers `trg_01_sync_member_org_role_from_hierarchy` e `trg_cascade_role_level_to_members` garantem consistência automática entre `role_id`/`hierarchy_level`/`owner_user_id` e `org_role` legado. |
| **Banco & RLS** | **1.3 Zero FKs Circulares** | Removidas `studio_project_documents.main_branch_id` e `studio_document_commits.public_comment_id`; `base_commit_id`/`head_commit_id` declarados `NULLABLE` com `ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED` e ordem de escrita explícita. |
| **Banco & RLS** | **1.4 Trava `P7-A` Server-Side** | Criada `studio_publish_audit_log` + trigger `trg_protect_studio_publish_override` + validação server-side em [vault-save/route.ts](file:///home/stangorlini/Aurtistic/src/app/api/studio/vault-save/route.ts#L6-L136) e `POST /api/studio/publish-authorize` com token HMAC de 5 min para o HUB. |
| **Banco & RLS** | **1.5 Storage/Assets em Supervisão** | Emissão de ticket Edge restrito por arquivo (`allowedPaths`, `readOnly: true`, TTL 15 min) em `rehydrateStudioDraftAction` no modo supervisor + cópia de assets pessoais para `studio/projects/<id>/assets` ao promover. |
| **Banco & RLS** | **1.6 Colunas Fechadas** | `studio_document_branches.status IN ('open', 'merged', 'archived', 'deleted')`, bloqueio de escrita em branch `merged` via trigger e remoção definitiva de `reports_to_member_id` na V2. |
| **Segurança UI** | **1.7 Sanitização Markdown + LaTeX** | `StudioSafeMarkdownView.tsx` baseado em JSX puro sobre [md-latex-tokenizer.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/md-latex-tokenizer.ts#L1-L96) e AST de [latex-canvas-renderer.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/latex-canvas-renderer.ts#L1-L120), **sem `dangerouslySetInnerHTML`** e com whitelist `^https?://`. |
| **Testes** | **1.8 Testes Reais SQL/RLS** | Adicionados `tests/sql/test_studio_rls_and_triggers.sql` e runner `tests/test_studio_postgres_rls.mjs` rodando em transação `BEGIN ... ROLLBACK` contra o PostgreSQL real. |
| **Regras** | **2.1 Conflito Pós-Aprovação (`D3`)** | Commits `pending_review` cujo `parent_commit_id <> main.head_commit_id` retornam `409 STALE_POST_APPROVAL_COMMIT` e exigem **Merge Assistido (`P6-A`)**. |
| **Regras** | **2.2–2.3 `main` na Elaboração vs. Pós-Aprovação** | Na `Elaboração`, `main` protegida orienta criação/uso de branch (nunca vira commit pós-aprovação). Em `Aprovado`, Canvas e rename/delete/create de arquivos ficam travados (exigem Reabrir); edições de texto viram `pending_review`. |
| **Regras** | **2.4 Lock Otimista no Canvas (`M6.1`)** | `saveProjectCanvasAction` exige `expectedCanvasVersion`; `409` pausa autosave remoto, preserva cópia no IndexedDB e oferece recarregar, salvar em rascunho privado ou sobrescrever. |
| **Regras** | **2.5 Precedência `can_approve_studio_gate`** | Fórmula booleana formalizada passo a passo + `can_view_org_member_drafts` (`is_org_owner OR role.can_view_all_drafts = TRUE`, editável para Diretor Nv. 100). |
| **Regras** | **2.6 Máquina de Estados Completa** | `Sugestão -> Elaboração` controlada por `organizations.require_idea_approval`; voltar a `Elaboração` reseta `script_approved_*`; voltar à `Criação` preserva roteiro; regras explícitas de `Arquivado` e `Reabrir`. |
| **Regras** | **2.7 Escopo & Ciclo de `studio_draft_feedback`** | 3 slots **por organização** + 3 pessoais; feedbacks privados nunca vazam para `studio_project_comments` e possuem `read_at` para notificação de não lidos ao autor. |
| **Preview** | **3.1–3.3 Preview Sem Bugs & 100% V2** | `:root` fallback, escape seguro + event delegation, LCS diff real Unified/Split, multi-projeto real, Merge Assistido 3-way + branch `merged` read-only, dropdown de branch funcional no Canvas, lock `409` no Canvas, modais de edição/promoção de rascunho, feedback visível ao autor, regressão de fases, auditoria e subequipes editáveis. |

A tabela acima registra todas as correções fechadas entre a V1 e a V2, eliminando pontos de ambiguidade em banco de dados, concorrência e interface antes de qualquer alteração em produção.

---

## 1. Regras Fechadas da V2 (`D1–D10` e `P1-A–P7-A`)

### 1.1 Pedidos Originais do Usuário vs. Estado Atual do Aurtistic

| # | Requisito Solicitado | Estado Atual Verificado no Código | Solução Estrutural Fechada na V2 |
|---|---|---|---|
| **1** | **Editar projetos no Studio desde as ideias até a aprovação** | [OrganizationPostStudio.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/OrganizationPostStudio.tsx#L47-L95) opera apenas em `launcher -> editor -> publish` voltado para artes visuais. | Novo ciclo `launcher -> project -> editor -> publish` gerenciado por `studio_projects`, cobrindo da concepção à homologação. |
| **2** | **Criar projeto no Studio visível para toda a organização** | Hoje há apenas rascunhos filtrados por `user_id` em [route.ts](file:///home/stangorlini/Aurtistic/src/app/api/studio/drafts/route.ts#L7-L231) e salvamento em Cofre via [vault-save/route.ts](file:///home/stangorlini/Aurtistic/src/app/api/studio/vault-save/route.ts#L6-L136). | Nova entidade `studio_projects` vinculada a `organization_id`, listada em Kanban/Lista compartilhada no [StudioLauncherView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioLauncherView.tsx#L14-L240). |
| **3** | **Os 3 rascunhos servem para antes de mandar para a organização (e o responsável vê os rascunhos de todos)** | [17_studio_personal_drafts_scope.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/17_studio_personal_drafts_scope.sql#L54-L79) permite leitura aberta por qualquer membro da org; [StudioDraftVersionsDrawer.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioDraftVersionsDrawer.tsx#L15-L120) só guarda slots visuais. | 3 slots **por organização** (+ 3 no Pessoal) como pré-projetos completos (`draft_kind: 'visual' \| 'project'`), ocultos de colegas comuns e visíveis em leitura + feedback privado (`studio_draft_feedback`) + tickets de mídia restritos por arquivo para o Responsável. |
| **4** | **Fases: Sugestão (objetivos + metodologia), Elaboração (roteiros/propostas), Criação, Comentários até Aprovação** | Não existe máquina de estados nem campos de objetivos/metodologia em [StudioContext.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioContext.tsx#L35-L120). | Pipeline oficial em **5 fases** (`sugestao`, `elaboracao`, `criacao`, `revisao`, `aprovado`) + `arquivado`, com regressões controladas e invalidação automática de selos quando aplicável. |
| **5** | **Editar textos no Studio (roteiros, propostas, legendas)** | Hoje o Studio só edita camadas `StudioTextLayer` no canvas; notas Markdown ficam isoladas no Cofre. | Novo **Editor Multi-Arquivo de Textos & Roteiros** (`proposta.md`, `roteiro.md`, `legenda.md`, `+ Novo arquivo`) renderizado em JSX seguro via [md-latex-tokenizer.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/md-latex-tokenizer.ts#L1-L96). |
| **6** | **Colaboração estilo GitHub no mesmo arquivo (branches múltiplas, exclusão pelo responsável, comentários e commits pós-aprovação)** | Não há versionamento de texto, branches, diff linha a linha nem comentários ancorados. | Modelo Git no Postgres: `main` protegida + **múltiplas branches por arquivo**, Diff LCS Unified/Split, **Merge Assistido**, branch `merged` somente leitura, soft-delete auditável, comentários/sugestões inline e **commits públicos pós-aprovação** com resolução de commit *stale*. |
| **7** | **Hierarquia de organizações para aprovação (Responsável Máximo automático/transferível; só o responsável aprova post/roteiro)** | [06_multi_organizations_v4_complete.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/06_multi_organizations_v4_complete.sql#L28-L59) tem apenas `org_role IN ('admin', 'member', 'guest')`; [create_new_organization](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/10_org_idv_and_post_studio_presets.sql#L30-L85) não define `owner_user_id` transferível; [OrganizationAdminModal.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/OrganizationAdminModal.tsx#L658-L716) não gerencia cargos nem alçadas. | Novo **Sistema de Hierarquia & Alçadas** (`owner_user_id` dinâmico sem UUID fixo + sucessão automática + `organization_roles` sincronizado com `org_role` via trigger + `lead_member_id` em subequipes), blindado por **Triggers + RLS**. |

Em termos práticos, esta tabela mostra que a V2 não apenas conecta as ideias, roteiros e artes em um só fluxo dentro do Studio, como também fecha todas as fronteiras de segurança entre as camadas do sistema. Cada recurso visual na interface possui respaldo direto em regras de banco de dados, locks otimistas de concorrência e contratos de API server-side.

### 1.2 Matriz Consolidada das 17 Decisões Fechadas (`D1–D10` + `P1-A–P7-A`)

| Código | Regra Fechada | Comportamento Exato na V2 |
|---|---|---|
| **D1 + P5-A** | **Hierarquia Híbrida + Responsável Máximo Transferível** | O criador vira `owner_user_id` (`ON DELETE SET NULL`). Transferência feita pelo Owner atual via RPC converte o antigo Owner automaticamente para **Diretor/Admin (Nv. 100)**. Exclusão de conta do Owner exige transferência prévia na UI ou dispara sucessão automática no Postgres. |
| **D2** | **Gates Configuráveis por Entregável** | `Sugestão -> Elaboração` respeita `organizations.require_idea_approval`. `Elaboração -> Criação` exige gate `roteiro`. `Revisão -> Aprovado` exige gate `final`. Projetos focados só em roteiro ou só em arte podem pular fases via `skip_phases`. |
| **D3** | **Edição Pós-Aprovação como Commit Público** | Quando `phase = 'aprovado'`, edições de texto geram commit `pending_review` com comentário público (`anchor_type = 'commit_review'`), sem alterar a `main`. Se um 2º commit estiver defasado (`parent_commit_id <> main.head_commit_id`), exige **Merge Assistido (`409`)**. |
| **D4 + P1-A + P4-A + P6-A** | **Branches por Arquivo, Soft-Delete & Merge Assistido** | Branches independentes por arquivo (`status IN ('open','merged','archived','deleted')`). Na `Elaboração`, `main` protegida orienta abrir/editar branch. Após merge, a branch passa para `merged` (**somente leitura**). Responsável exclui qualquer branch não-`main` e autor exclui a própria branch `open` via soft-delete. Conflitos abrem Merge Assistido lado a lado. |
| **D5** | **Múltiplos Arquivos Markdown + LaTeX** | Múltiplos arquivos por projeto (`proposta.md`, `roteiro.md`, `legenda.md`, `+ Novo arquivo`), renderizados com JSX puro anti-XSS + contagem de palavras e tempo de fala. |
| **D6** | **Pins Clicáveis no Canvas** | Pins `(x, y)` normalizados por slide sincronizados com a timeline de revisão. |
| **D7 + P2-A + P3-A** | **3 Rascunhos por Org & Supervisão Somente Leitura** | 3 slots **por organização** + 3 pessoais. Visíveis apenas ao autor e a quem satisfaz `can_view_org_member_drafts` (`Owner` OU `role.can_view_all_drafts = TRUE`). Supervisores leem roteiro/slides (com tickets de mídia por arquivo) e enviam feedback privado com controle de leitura (`read_at`). |
| **D8** | **Liberação Padrão do Slot & Isolamento de Feedback** | Promover rascunho libera o slot por padrão (checkbox opcional *"Manter cópia privada"*). `studio_draft_feedback` nunca vaza para o projeto público e é removido em cascata se o slot for liberado. |
| **D9 + P7-A** | **Integrações & Trava Server-Side de Publicação** | Legenda vem de `legenda.md`; promoção de demandas (`organization_requests`) e links para Metas/Tarefas. Salvar em `studio/prontos` ou publicar no HUB antes de `Aprovado` é bloqueado no servidor para membros comuns, com **override auditado** (`studio_publish_audit_log`) para Owner/Admin; download PNG/PDF permanece livre. |
| **D10** | **Studio Pessoal & Embed** | Studio Pessoal (`scope="personal"`) mantém 3 rascunhos + editor de textos pessoal + canvas sem hierarquia. `/embed/studio` recebe o fluxo organizacional completo. |

A combinação dessas regras fecha todos os cenários de exceção que surgem quando equipes trabalham juntas: múltiplos editores no mesmo texto, edições concorrentes no mesmo slide, dois revisores tentando aprovar alterações pós-aprovação ao mesmo tempo, saída de um dono de organização e acesso seguro às imagens de rascunhos privados.

---

## 2. Como o Novo Studio Vai Funcionar na Prática (6 Pilares Explicados)

| Pilar | Conceito Antes (Studio Atual) | Conceito Novo (Studio V2) | Benefício Central |
|---|---|---|---|
| **1. Projeto vs. Arquivo** | Prancheta isolada de slides | Entidade `Projeto` compartilhada com ciclo completo | Toda a organização acompanha ideia, texto, arte e histórico no mesmo lugar |
| **2. Edição de Textos** | Texto apenas em camadas gráficas no Canvas | Editor multi-arquivo JSX seguro (Markdown + LaTeX) | Roteiros e legendas nascem no Studio e alimentam os slides |
| **3. Versionamento & Concorrência** | Rascunho único sobrescrito por slot | Commits imutáveis `v1..vN` + Lock Otimista (Textos & Canvas `409`) | Zero perda de trabalho quando vários editores colaboram |
| **4. Branches & Pós-Aprovação** | Não existia controle paralelo ou pós-aprovação | `main` protegida + N branches por arquivo + `merged` read-only + commits públicos | Opções paralelas coexistem sem corromper o aprovado |
| **5. Divisão em 5 Etapas** | Fluxo linear `launcher -> editor -> publish` | `3 Rascunhos` → `Sugestão` → `Elaboração` → `Criação` → `Revisão` → `Aprovado` | Máquina de estados clara com gates e regressão controlada |
| **6. Hierarquia & Titularidade** | Apenas `admin / member / guest` | `Owner` dinâmico transferível + cargos Nv. `10..100` (sync trigger) + líderes de subequipe | Só o responsável autorizado aprova roteiros, posts e overrides |

### Pilar 1 — De Arquivo Solto para Projeto Completo
O Studio deixa de abrir diretamente em uma prancheta avulsa e passa a organizar o trabalho em torno de um **Projeto da Organização**. Cada projeto agrega objetivos, metodologia proposta, múltiplos documentos de texto, slides do Canvas com controle de versão, pins de revisão, histórico de aprovações e vínculos opcionais com metas, tarefas e demandas organizacionais.

### Pilar 2 — Edição Nativa de Textos & Roteiros no Studio (Anti-XSS)
Dentro do projeto, a equipe edita múltiplos arquivos (`proposta.md`, `roteiro.md`, `legenda.md` ou arquivos extras) usando Markdown e fórmulas LaTeX. A renderização utiliza o tokenizador já existente no projeto ([md-latex-tokenizer.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/md-latex-tokenizer.ts#L1-L96)) convertido para **componentes React puros sem `dangerouslySetInnerHTML`**, garantindo imunidade contra XSS mesmo com múltiplos colaboradores comentando e editando textos, além de exibir contagem de palavras e tempo estimado de fala para roteiros de vídeo.

### Pilar 3 — Versionamento Imutável & Concorrência (Textos e Canvas)
Tanto o texto quanto o Canvas visual possuem proteção contra sobrescrita silenciosa. Nos documentos, cada gravação gera um commit imutável `v1, v2...` validado por `expectedVersion`. No Canvas, `saveProjectCanvasAction` valida `expectedCanvasVersion`: caso outra pessoa tenha salvado uma alteração antes, o servidor retorna `409 Conflict`, o autosave remoto pausa preservando o trabalho no IndexedDB local e o usuário escolhe entre recarregar o servidor, guardar sua cópia em um dos 3 Rascunhos Privados ou sobrescrever explicitamente.

### Pilar 4 — Branches por Arquivo, Exclusão Auditável & Regras Pós-Aprovação
Durante a `Elaboração`, cada arquivo possui uma branch `main` protegida e quantas branches alternativas forem necessárias (`alt/gancho-curto`, `alt/tom-tecnico`). Quem não tem permissão de escrita direta na `main` edita ou cria uma branch alternativa (sem gerar ruído de pós-aprovação). Quando uma branch é mesclada na `main` (com **Merge Assistido** caso haja conflito), ela muda para `status = 'merged'` e torna-se **somente leitura** por trigger no banco. Já quando o projeto alcança a fase `Aprovado`, o Canvas e a criação/renomeação/exclusão de arquivos são travados (exigindo **Reabrir** o projeto para mudanças visuais ou estruturais), enquanto ajustes de texto geram commits `pending_review` em comentário público; caso mais de um commit fique pendente ao mesmo tempo, o segundo exige Merge Assistido para não apagar o primeiro.

### Pilar 5 — Divisão em 5 Etapas, Regressões & 3 Rascunhos Pré-Envio
Cada membro dispõe de **3 slots por organização** (+ 3 no Studio Pessoal) para amadurecer ideia, roteiro e slides antes de publicar no mural da org. Supervisores autorizados (`Owner` ou cargo com `can_view_all_drafts`) visualizam esses rascunhos em leitura — com tickets de mídia temporários restritos por arquivo — e deixam orientações privadas com indicador de leitura (`read_at`) que nunca vazam para o projeto público quando promovido. No projeto compartilhado, a máquina de estados governa avanços e retornos: voltar para `Criação` preserva a aprovação do roteiro, enquanto voltar para `Elaboração` reseta `script_approved_*` para nova validação.

### Pilar 6 — Hierarquia, Precedência de Alçadas & Sucessão do Responsável Máximo
A alçada de aprovação e supervisão segue uma ordem exata e auditável no PostgreSQL (detalhada na Seção 3.4). A coluna legada `org_role` permanece sincronizada em tempo real por triggers no banco sempre que cargos ou níveis mudam, garantindo que políticas legadas de Cofre e Reuniões continuem funcionando sem brechas. Caso a conta de um Owner seja deletada no `auth.users`, `ON DELETE SET NULL` evita bloqueio de exclusão e promove automaticamente o Diretor/Admin mais antigo da organização com registro em auditoria.

---

## 3. Diagramas, Máquina de Estados & Regras de Precedência

### 3.1 Fluxo Ponta a Ponta & Branches

```mermaid
flowchart LR
  subgraph PRIV["3 Rascunhos por Org (Autor + Supervisão Somente Leitura)"]
    S1["Slot 1 (Ideia+Roteiro+Slides)"]
    S2["Slot 2"]
    S3["Slot 3"]
  end

  subgraph ORG["Projeto da Organização (Visível para Toda a Equipe)"]
    F1["1. Sugestão\n(Objetivos + Metodologia)"]
    F2["2. Elaboração\n(Múltiplos Arquivos +\nBranches por Arquivo)"]
    F3["3. Criação\n(Canvas c/ Lock 409 +\nRoteiro lado a lado)"]
    F4["4. Revisão\n(Pins Clicáveis +\nMerge Assistido)"]
    F5["5. Aprovado\n(Canvas Travado +\nSelo Homologado)"]
  end

  subgraph POS["Pós-Aprovação & Entrega Server-Side"]
    PC["Edição de Texto Pós-Aprovação\n(Commit pending_review +\nMerge Assistido se stale)"]
    PUB["Cofre studio/prontos / HUB\n(Trava P7-A + Audit Log)"]
  end

  S1 & S2 & S3 -->|"Promover (feedback privado fica isolado)"| F1
  F1 -->|"Avançar (require_idea_approval)"| F2
  F2 -->|"Gate Roteiro"| F3
  F3 -->|"Enviar p/ Revisão"| F4
  F4 -->|"Ajuste Visual (mantém roteiro)"| F3
  F4 -->|"Ajuste Texto (reseta roteiro)"| F2
  F4 -->|"Gate Final"| F5
  F5 -->|"Editar texto"| PC
  PC -->|"Aprovar Commit"| F5
  F5 --> PUB
```

### 3.2 Máquina de Estados Completa (`studio_projects.phase`)

```mermaid
stateDiagram-v2
  [*] --> sugestao : "Criação ou Promoção de Rascunho"
  sugestao --> elaboracao : "Avanço livre ou Gate Sugestão (se require_idea_approval = true)"
  elaboracao --> criacao : "Gate Roteiro aprovado (grava script_approved_*)"
  elaboracao --> revisao : "Gate Roteiro aprovado (se 'criacao' em skip_phases)"
  criacao --> revisao : "Membro envia para revisão"
  revisao --> criacao : "Solicitar Alterações Visuais (mantém script_approved_*)"
  revisao --> elaboracao : "Solicitar Alterações de Texto (reseta script_approved_*)"
  criacao --> elaboracao : "Voltar para texto (reseta script_approved_*)"
  revisao --> aprovado : "Gate Final aprovado (grava final_approved_*)"
  aprovado --> revisao : "Reabrir projeto (reseta final_approved_*)"
  aprovado --> elaboracao : "Reabrir p/ texto (reseta final_approved_* e script_approved_*)"
  sugestao --> arquivado : "Arquivar (Owner/Diretor/Líder/Dono)"
  elaboracao --> arquivado : "Arquivar (Owner/Diretor/Líder/Dono)"
  criacao --> arquivado : "Arquivar (Owner/Diretor/Líder/Dono)"
  revisao --> arquivado : "Arquivar (Owner/Diretor/Líder/Dono)"
  aprovado --> arquivado : "Arquivar (somente Owner/Diretor/Aprovador Final)"
  arquivado --> sugestao : "Restaurar para archived_from_phase"
```

### 3.3 Modelo Entidade-Relacionamento Sem FKs Circulares

```mermaid
erDiagram
  organizations ||--o{ organization_roles : "define cargos"
  organizations ||--o{ organization_subteams : "possui subequipes"
  organizations ||--o{ organization_members : "possui membros"
  organizations ||--o{ organization_ownership_audit : "audita titularidade"
  organizations ||--o{ studio_projects : "publica projetos"
  organizations ||--o{ studio_publish_audit_log : "audita publicacao e override"

  studio_draft_versions ||--o{ studio_draft_feedback : "feedback privado isolado"

  studio_projects ||--o{ studio_project_documents : "contem arquivos"
  studio_projects ||--o{ studio_project_comments : "comentarios, pins e commit_review"
  studio_projects ||--o{ studio_project_approvals : "historico de gates"
  studio_projects ||--o{ studio_publish_audit_log : "publicacoes oficiais"

  studio_project_documents ||--o{ studio_document_branches : "N branches (1 main via indice parcial)"
  studio_document_branches ||--o{ studio_document_commits : "commits imutaveis"
  studio_document_commits ||--o| studio_project_comments : "1 comentario commit_review"
```

### 3.4 Matriz Exata de Precedência (`can_approve_studio_gate` e `can_view_org_member_drafts`)

| Regra / Gate | 1. Membership Ativo | 2. Topo (`Owner` ou `org_role = 'admin'`) | 3. Aprovador Designado no Projeto | 4. Fallback por Subequipe & Cargo (`organization_roles`) |
|---|---|---|---|---|
| **`sugestao`** | Obrigatório | Sempre `TRUE` | — | `role.can_approve_ideas = TRUE` OR `(subteam_id IS NOT NULL AND subteam.lead_member_id = member.id)` |
| **`roteiro`** | Obrigatório | Sempre `TRUE` | Se `script_approver_member_id IS NOT NULL`, **exige** `member.id = script_approver_member_id` (ou Topo) | Caso `NULL`: `role.can_approve_scripts = TRUE` OR `(subteam_id IS NOT NULL AND subteam.lead_member_id = member.id)` |
| **`criacao`** | Obrigatório | Sempre `TRUE` | Se `visual_approver_member_id IS NOT NULL`, **exige** `member.id = visual_approver_member_id` (ou Topo) | Caso `NULL`: `role.can_approve_posts = TRUE` OR `(subteam_id IS NOT NULL AND subteam.lead_member_id = member.id)` |
| **`final` & `post_approval_commit`** | Obrigatório | Sempre `TRUE` | Se `visual_approver_member_id IS NOT NULL`, **exige** `member.id = visual_approver_member_id` (ou Topo) | Caso `NULL`: **exige** `role.can_approve_posts = TRUE` (não libera por liderança genérica sem flag) |
| **`can_view_org_member_drafts`** | Obrigatório | `is_org_owner(org_id)` é sempre `TRUE` | — | Para todos os demais (incluindo Diretor Nv. 100, que vem `TRUE` por padrão mas é editável): `role.can_view_all_drafts = TRUE` |

A precedência mostrada na tabela garante que não haja contradição entre a UI e as triggers do PostgreSQL. Quando um projeto nomeia explicitamente um responsável pelo roteiro (`script_approver_member_id`) ou pela arte final (`visual_approver_member_id`), o fallback genérico é substituído por aquela pessoa específica — preservando sempre o poder máximo do `owner_user_id` e dos administradores (`org_role = 'admin'`). Já a supervisão de rascunhos privados é sempre liberada ao Owner e controlada exatamente pela flag booleana editável `can_view_all_drafts` para os demais cargos.

### 3.5 Regras Pós-Aprovação por Recurso (Quando `phase = 'aprovado'`)

| Recurso | Comportamento em `phase <> 'aprovado'` | Comportamento em `phase = 'aprovado'` |
|---|---|---|
| **Edição de texto existente** | Edita branch alternativa (ou `main` se `can_direct_edit_main`). Nunca gera commit pós-aprovação. | Gera commit `pending_review` + comentário público (`D3`). Se `parent_commit_id <> main.head_commit_id`, exige Merge Assistido (`409`). |
| **Branches alternativas** | Criação, edição e merge livre por alçada; após merge vira `merged` (read-only). | Novas branches funcionam apenas como rascunho futuro; merge na `main` exige gate `post_approval_commit` ou Reabrir projeto. |
| **Criar / Renomear / Excluir arquivos** | Permitido por membros autorizados. | **Bloqueado** no servidor (`423 Locked`); exige **Reabrir Projeto**. |
| **Slides no Studio Canvas** | Edição com Lock Otimista (`expectedCanvasVersion` + `409 Conflict`). | **Somente leitura (`423 Locked`)**; exige clicar **"Reabrir Projeto"** (reseta `final_approved_*`). |
| **Publicar em `studio/prontos` ou HUB** | Bloqueado para membros (`403`); Owner/Admin pode fazer **override auditado** (`studio_publish_audit_log`). | Liberado com selo homologado e registro em `studio_publish_audit_log`. |

Esta matriz elimina ambiguidades sobre o que permanece protegido após a homologação final: a arte visual e a estrutura de arquivos ficam congeladas para que o arquivo aprovado não divirja da revisão aprovada, enquanto melhorias pontuais de texto seguem a trilha pública auditável de commits pós-aprovação.

---

## 4. Plano V2 Dividido em 7 Módulos (Com Pedido de Origem por Atividade)

---

### Módulo 1 — Banco de Dados, Hierarquia, Owner Transferível & Blindagem RLS

#### Atividade M1.1 — Responsável Máximo Dinâmico, Transferível e Sucessão Segura (`owner_user_id`)
> **Pedido que ocasionou esta atividade:** *"o responsável máximo de cada organização definido automaticamente como quem criou a organização e isso deve ser transferível"* + *"remover UUID hardcoded e definir estratégia `ON DELETE` segura para ambientes limpos/CI"* (`D1` + `P5-A` + Correção `1.1`).

**O que será feito:**
- Criar `supabase/migrations/newsqls/20_org_hierarchy_and_studio_projects.sql`.
- Adicionar em `public.organizations`:
  - `owner_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL`
  - `ownership_transferred_at TIMESTAMPTZ`
  - `require_idea_approval BOOLEAN NOT NULL DEFAULT false`
  - Índice `idx_organizations_owner_user_id`.
- Executar backfill **100% dinâmico (zero UUID hardcoded)**:
  1. Se `created_by` existir em `auth.users`, usa `created_by`;
  2. Senão, seleciona o 1º membro `org_role = 'admin'` com `user_id` existente em `auth.users` (`ORDER BY created_at ASC, id ASC`);
  3. Senão, seleciona o 1º membro qualquer com `user_id` existente em `auth.users`;
  4. Senão (CI vazio), deixa `NULL` até o ingresso do primeiro administrador.
- Atualizar `public.create_new_organization(...)` (de [10_org_idv_and_post_studio_presets.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/10_org_idv_and_post_studio_presets.sql#L30-L85)) para gravar `owner_user_id = v_user_id`, seedar os 5 cargos padrão e vincular o criador.
- Criar `public.organization_ownership_audit` e a RPC `public.transfer_organization_ownership(p_org_id UUID, p_new_owner_member_id UUID, p_reason TEXT DEFAULT NULL)`:
  - Autoriza `(select auth.uid()) = v_org.owner_user_id` OU `(v_org.owner_user_id IS NULL AND public.is_org_admin(p_org_id))` OU `current_setting('role', true) = 'service_role'`.
  - Converte o antigo Owner automaticamente para `director` (Nv. 100 — `P5-A`) e promove o novo Owner.
- Sucessão automática caso a conta seja excluída direto no `auth.users`: trigger `AFTER UPDATE OF owner_user_id ON public.organizations` quando `OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS NULL` busca o Diretor/Admin mais antigo existente e registra `reason = 'auto_succession_on_owner_delete'` na auditoria. Na UI/Action (`deleteAurtisticProfile` em [aurtistic/actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/aurtistic/actions.ts#L32-L56)), impedir auto-exclusão se o usuário ainda for Owner de alguma organização com outros membros ativos.

#### Atividade M1.2 — Cargos Hierárquicos, Sincronização de `org_role` por Trigger & Líderes de Subequipe
> **Pedido que ocasionou esta atividade:** *"para aprovar devemos criar um sistema de hierarquia de organizações, onde só o responsável pode aprovar um post ou roteiro"* + *"sincronizar `org_role` legado via trigger no Postgres e fechar colunas soltas"* (`D1` + Correções `1.2` e `1.6`).

**O que será feito:**
- Criar `public.organization_roles` (`id`, `organization_id`, `slug`, `name`, `description`, `color`, `hierarchy_level INT CHECK (1..100)`, `can_manage_hierarchy`, `can_view_all_drafts`, `can_approve_ideas`, `can_approve_scripts`, `can_approve_posts`, `can_merge_branches`, `can_delete_any_branch`, `can_direct_edit_main`, `UNIQUE(organization_id, slug)`).
- Seed retrocompatível dos 5 cargos padrão (`director` 100 com `can_view_all_drafts = true`, `area_lead` 70, `reviewer` 50, `member` 20, `guest` 10).
- Expandir `public.organization_members` com `role_id UUID FK`, `custom_title TEXT` (**sem** `reports_to_member_id`, removido na V2) e expandir `public.organization_subteams` com `lead_member_id UUID FK`.
- Criar triggers `trg_01_sync_member_org_role_from_hierarchy` (`BEFORE INSERT OR UPDATE OF role_id, org_role ON organization_members`) e `trg_cascade_role_level_to_members` (`AFTER UPDATE OF hierarchy_level ON organization_roles`) para manter `org_role` 100% sincronizado com o cargo/nível no banco de dados.
- Atualizar [protect_org_member_privileges](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/14_security_rls_directory_and_atomic_features.sql#L281-L314) + trigger `BEFORE DELETE ON organization_members` protegendo `owner_user_id` contra rebaixamento/remoção e restringindo edição de `role_id`.

#### Atividade M1.3 — Supervisão de Rascunhos Pré-Envio & Feedback Privado Isolado
> **Pedido que ocasionou esta atividade:** *"os 3 rascunhos devem ser para antes de mandar para a organização... o responsável deve poder ver os rascunhos de todos"* + *"notificação de feedback privado ao autor sem vazar ao promover"* (`D7`, `D8`, `P2-A`, `P3-A` + Correção `2.7`).

**O que será feito:**
- Adicionar `draft_kind TEXT NOT NULL DEFAULT 'visual' CHECK (draft_kind IN ('visual', 'project'))` em `public.studio_draft_versions`.
- Remover policy aberta `"Org members can view org drafts"` (de [17_studio_personal_drafts_scope.sql](file:///home/stangorlini/Aurtistic/supabase/migrations/newsqls/17_studio_personal_drafts_scope.sql#L65-L77)).
- Criar `public.can_view_org_member_drafts(p_org_id UUID)` (`is_org_owner(p_org_id) OR role.can_view_all_drafts = TRUE`).
- Aplicar RLS em `studio_draft_versions`: `SELECT` para autor ou `can_view_org_member_drafts`; `INSERT/UPDATE/DELETE` exclusivo do autor.
- Criar `public.studio_draft_feedback` (`id`, `draft_id REFERENCES studio_draft_versions(id) ON DELETE CASCADE`, `org_id`, `author_id`, `body_markdown`, `read_at TIMESTAMPTZ`, `created_at`) com RLS permitindo leitura pelo autor do rascunho ou supervisores, escrita apenas por supervisores e `UPDATE (read_at)` pelo autor do rascunho.

#### Atividade M1.4 — Schema Completo Sem FKs Circulares, Trava `P7-A` & Triggers de Blindagem
> **Pedido que ocasionou esta atividade:** *"projetos em fases, múltiplos arquivos, múltiplas branches, commits pós-aprovação, pins clicáveis"* + *"resolver FKs circulares, tabela de override `P7-A` e branch `merged` somente leitura"* (`D2`–`D6`, `P1-A`, `P4-A`, `P7-A` + Correções `1.3`, `1.4`, `1.6`, `2.5`).

**O que será feito:**
- Criar `public.studio_projects` (`phase IN ('sugestao','elaboracao','criacao','revisao','aprovado','arquivado')`, `archived_from_phase`, `skip_phases`, `objectives_markdown`, `methodology_markdown`, `target_audience`, `project_type`, `script_approver_member_id`, `visual_approver_member_id`, `canvas_aspect_ratio`, `canvas_payload`, `canvas_version`, `script_approved_at/by`, `final_approved_at/by`, `linked_task_id`, `linked_goal_id`, `source_request_id`).
- Criar `public.studio_project_documents` (**sem** coluna `main_branch_id`, evitando FK circular).
- Criar `public.studio_document_branches` (`status IN ('open', 'merged', 'archived', 'deleted')`, `base_commit_id` e `head_commit_id` nullable com `DEFERRABLE INITIALLY DEFERRED`, índices parciais `UNIQUE (document_id) WHERE is_main = true AND deleted_at IS NULL` e `UNIQUE (document_id, branch_name) WHERE deleted_at IS NULL`).
- Criar `public.studio_document_commits` (**sem** coluna `public_comment_id`, evitando FK circular; `parent_commit_id` nullable, `approval_status IN ('auto_accepted','pending_review','approved','rejected')`).
- Criar `public.studio_project_comments` (`anchor_type IN ('project','document_line','branch_line','commit_review','canvas_pin')`, `commit_id REFERENCES studio_document_commits(id) ON DELETE CASCADE`, índice parcial único `UNIQUE (commit_id) WHERE anchor_type = 'commit_review' AND commit_id IS NOT NULL`).
- Criar `public.studio_project_approvals` e `public.studio_publish_audit_log` (`target IN ('org_vault_prontos','org_vault_modelos','hub_feed')`, `was_approved`, `was_override`, `override_reason`, `published_by`).
- Criar funções `can_approve_studio_gate` (conforme Seção 3.4), `can_manage_studio_branch`, e triggers:
  - `trg_protect_studio_project_approval` (gates + invalidação automática de `script_approved_*` / `final_approved_*` nas regressões + bloqueio de edição visual/arquivos em `aprovado`);
  - `trg_protect_non_open_branch_writes` (bloqueia commits/edições em branch `status <> 'open'`);
  - `trg_protect_main_branch_and_delete` (protege `main` e exige alçada para `deleted_at`);
  - `trg_protect_commit_approval` (valida alçada em `pending_review -> approved/rejected`);
  - `trg_protect_studio_publish_override` (valida Owner/Admin + justificativa mínima em overrides `P7-A`).

---

### Módulo 2 — Gestão de Hierarquia & Transferência de Titularidade (Backend + Admin UI)

#### Atividade M2.1 — Contratos TypeScript de Hierarquia & Projetos
> **Pedido que ocasionou esta atividade:** *"sistema de hierarquia, responsável máximo transferível, projetos em fases e branches"* (`D1`–`D6`).

**O que será feito:**
- Atualizar [src/types/organizations.ts](file:///home/stangorlini/Aurtistic/src/types/organizations.ts#L4-L120) com `OrganizationRole`, `OrganizationOwnershipAudit`, `owner_user_id` e `require_idea_approval` em `Organization`, `lead_member_id` em `OrganizationSubteam`, `role_id`, `role`, `custom_title` em `OrganizationMember` (sem `reports_to_member_id`).
- Criar `src/types/studio-projects.ts` com contratos estritos para projetos, documentos, branches (`'open' | 'merged' | 'archived' | 'deleted'`), commits, comentários/pins, aprovações, `StudioPublishAuditEntry` e `StudioApprovalCapabilities`.

#### Atividade M2.2 — Server Actions de Hierarquia, Transferência e Trava na Exclusão de Conta
> **Pedido que ocasionou esta atividade:** *"transferência de titularidade, gestão de cargos e proteção ao deletar conta do Owner"* (`D1` + `P5-A` + Correções `1.1`, `1.2`).

**O que será feito:**
- Criar `src/app/(dashboard)/organizacoes/hierarchy-actions.ts`: `getOrganizationHierarchyAction`, `upsertOrganizationRoleAction`, `deleteOrganizationRoleAction`, `assignMemberHierarchyAction`, `setSubteamLeadAction`, `updateOrgIdeaGatePolicyAction` e `transferOrganizationOwnershipAction`.
- Atualizar `deleteAurtisticProfile` em [src/app/(dashboard)/aurtistic/actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/aurtistic/actions.ts#L32-L56) para verificar se o usuário é `owner_user_id` de alguma organização com outros membros ativos e bloquear com mensagem orientando transferir a titularidade antes de excluir a conta.

#### Atividade M2.3 — Painel Administrativo de Hierarquia & Titularidade
> **Pedido que ocasionou esta atividade:** *"configurar responsáveis, cargos e transferir o responsável máximo pela UI"* (`D1` + `P5-A` + `P2-A`).

**O que será feito:**
- Atualizar [OrganizationAdminModal.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/OrganizationAdminModal.tsx#L658-L716) com aba **`Hierarquia & Titularidade`**:
  - Card do **Responsável Máximo (Owner)** com histórico `organization_ownership_audit` e modal de transferência (exigindo digitar o nome da org).
  - Matriz editável de cargos (`hierarchy_level` e todas as flags, inclusive `can_view_all_drafts` para Diretor Nv. 100) + toggle `Exigir aprovação na fase Sugestão`.
  - Seletor de **Responsável (Líder)** em cada subequipe e atribuição de cargo para cada membro.

---

### Módulo 3 — 3 Rascunhos Completos, Supervisão, Assets Edge & Promoção

#### Atividade M3.1 — API de Rascunhos, Tickets de Storage para Supervisão & Feedback Privado
> **Pedido que ocasionou esta atividade:** *"3 rascunhos completos pré-envio... responsável ver os rascunhos de todos sem 403 nas imagens e dar feedback privado"* (`D7` + `P2-A` + `P3-A` + Correções `1.5`, `2.7`).

**O que será feito:**
- Atualizar [src/app/api/studio/drafts/route.ts](file:///home/stangorlini/Aurtistic/src/app/api/studio/drafts/route.ts#L7-L231):
  - Suportar `draftKind: 'visual' | 'project'` e `projectDraftMeta` nos 3 slots **por organização** (`scope_key = 'org:' || orgId`) + 3 pessoais.
  - Implementar `GET ?scope=org&orgSlug=...&mode=supervisor` validado via `can_view_org_member_drafts`; reidratar imagens pessoais do autor no rascunho usando `rehydrateStudioDraftAction(..., { supervisorMode: true })` em [studio-actions.ts](file:///home/stangorlini/Aurtistic/src/app/(dashboard)/organizacoes/studio-actions.ts#L1063-L1249), emitindo ticket Edge **restrito por arquivo** (`allowedPaths: [relPath]`, `readOnly: true`, TTL 15 min).
  - Implementar endpoints/actions para criar feedback privado (`studio_draft_feedback`) e marcar como lido (`read_at`) quando o autor abrir o slot.
- Atualizar [studio-idb.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/studio-idb.ts#L37-L120) e [types.ts](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/types.ts#L295-L307).

#### Atividade M3.2 — Drawers de Rascunhos, Supervisão & Promoção Isolada
> **Pedido que ocasionou esta atividade:** *"enviar para a organização liberando slot por padrão, mantendo feedback privado fora do projeto público"* (`D7` + `D8` + `P3-A` + Correção `2.7`).

**O que será feito:**
- Atualizar [StudioDraftVersionsDrawer.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioDraftVersionsDrawer.tsx#L88-L120) exibindo badge de feedbacks não lidos, tipo (`Projeto` / `Visual`) e botão **"Enviar p/ Organização"**.
- Criar `src/components/organizacoes/studio/StudioPromoteDraftModal.tsx`: configura título, tipo, fase inicial, subequipe, aprovadores específicos e checkbox **"Liberar slot após enviar"** (marcado por padrão); ao promover, copia eventuais assets pessoais referenciados para `studio/projects/<projectId>/assets` do cofre da organização (garantindo visibilidade para toda a equipe) e **não** migra `studio_draft_feedback`.
- Criar `src/components/organizacoes/studio/StudioSupervisorDraftsDrawer.tsx`: somente leitura (ideia + roteiro + preview dos slides) + caixa de feedback privado ao autor.

---

### Módulo 4 — Hub de Projetos da Organização, Máquina de 5 Fases & Fase Sugestão

#### Atividade M4.1 — Server Actions da Máquina de Estados & Arquivamento
> **Pedido que ocasionou esta atividade:** *"criar projeto visível para toda a organização com fases Sugestão, Elaboração, Criação, Revisão, Aprovado e Arquivamento"* (`D2`, `D9` + Correção `2.6`).

**O que será feito:**
- Criar `src/app/(dashboard)/organizacoes/studio-projects-actions.ts`:
  - `listOrgStudioProjectsAction`, `getStudioProjectDetailAction` (retornando `myCapabilities` calculado com a precedência exata da Seção 3.4).
  - `createStudioProjectAction` / `createStudioProjectFromDraftAction` (já criam `proposta.md`, `roteiro.md`, `legenda.md` com branch `main` e commit `v1` em ordem não-circular).
  - `updateStudioProjectMetaAction` (bloqueado se `phase = 'aprovado'`).
  - `transitionStudioProjectPhaseAction` (executa avanços, gates, regressões com reset de `script_approved_*` ao voltar para `elaboracao`, `Reabrir` de `aprovado` e `Arquivar/Desarquivar` com `archived_from_phase`).

#### Atividade M4.2 — Launcher Compartilhado & Shell do Projeto (Fase Sugestão)
> **Pedido que ocasionou esta atividade:** *"no Studio criar projeto visível para todos... Sugestão com objetivos e metodologia proposta"* (`D2`, `D7`).

**O que será feito:**
- Atualizar [OrganizationPostStudio.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/OrganizationPostStudio.tsx#L47-L95) e [StudioContext.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioContext.tsx#L35-L120) com `StudioStage = 'launcher' | 'project' | 'editor' | 'publish'` e `activeProject`.
- Atualizar [StudioLauncherView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioLauncherView.tsx#L111-L240) (`scope === 'org'`): Kanban 5 fases / Lista, filtros, **Meus 3 Rascunhos Pré-Envio** e botão **"👁️ Supervisão de Rascunhos"**.
- Criar `StudioProjectShellView.tsx` (Stepper 5 fases + badges de aprovação + histórico de homologações) e `StudioProjectIdeaPanel.tsx` (Objetivos, Metodologia Proposta, público-alvo e comentários).

---

### Módulo 5 — Editor de Textos/Roteiros Estilo GitHub (JSX Anti-XSS, Branches por Arquivo, Merge Assistido & Pós-Aprovação)

#### Atividade M5.1 — Motor Puro de Diff LCS, Merge 3-Way e Renderizador Safe JSX
> **Pedido que ocasionou esta atividade:** *"como o GitHub para editar o mesmo arquivo, comparar diferenças e renderizar Markdown + LaTeX sem XSS"* (`D4`, `D5`, `P6-A` + Correção `1.7`).

**O que será feito:**
- Criar `src/lib/studio/text-diff.ts` (`computeLineDiff` LCS/Myers, `buildSplitDiffRows`, `applyLineSuggestion`, `checkThreeWayMergeable`).
- Criar `src/components/organizacoes/studio/StudioSafeMarkdownView.tsx`: utiliza `parseMarkdownBlockLine` e `tokenizeMarkdownAndLatexLine` de [md-latex-tokenizer.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/md-latex-tokenizer.ts#L1-L96) renderizando **JSX React puro (zero `dangerouslySetInnerHTML`)**, links restritos a `^https?://` e fórmulas LaTeX via AST de [latex-canvas-renderer.ts](file:///home/stangorlini/Aurtistic/src/lib/studio/latex-canvas-renderer.ts#L1-L120).

#### Atividade M5.2 — Server Actions de Multi-Arquivo, Branches por Arquivo, Concorrência & Pós-Aprovação
> **Pedido que ocasionou esta atividade:** *"múltiplos arquivos... múltiplas branches... excluir branch pelo responsável... separar main na elaboração vs. commit público pós-aprovação com resolução de conflito"* (`D3`–`D5`, `P1-A`, `P4-A`, `P6-A` + Correções `1.3`, `1.6`, `2.1`–`2.3`).

**O que será feito:**
- Criar `src/app/(dashboard)/organizacoes/studio-docs-actions.ts`:
  - `createProjectDocumentAction`, `renameProjectDocumentAction`, `deleteProjectDocumentAction` (**bloqueadas** se `project.phase = 'aprovado'`, retornando `423 Locked`).
  - `createDocumentBranchAction` (ordem segura: `INSERT branch (head_commit_id = NULL)` → `INSERT commit` → `UPDATE branch.head_commit_id`).
  - `commitToBranchAction({ branchId, expectedVersion, newContent, commitMessage })`:
    - Lock otimista (`WHERE current_version = expectedVersion AND status = 'open'`).
    - Se `project.phase <> 'aprovado'` e usuário sem `can_direct_edit_main` tentar commitar na `main`, retorna `403` orientando criar/editar uma branch alternativa (**sem** gerar commit pós-aprovação).
    - Se `project.phase = 'aprovado'`, grava commit `approval_status = 'pending_review'` com `parent_commit_id = main.head_commit_id` e cria comentário raiz `anchor_type = 'commit_review'` (Seção 3.5).
  - `mergeBranchIntoMainAction`: exige `branch.status = 'open'`, suporta `resolvedContent` do Merge Assistido (`P6-A`), atualiza `main` e marca a branch origem como **`status = 'merged'` (somente leitura)**.
  - `deleteDocumentBranchAction`: bloqueia `is_main = true`, exige alçada (`can_delete_any_branch` / Responsável ou autor antes do merge — `P4-A`) e aplica soft-delete (`status = 'deleted'`, `deleted_at`, `deleted_by`).
  - `reviewPostApprovalCommitAction({ commitId, decision, resolvedContent? })`: se `decision = 'approved'` e `commit.parent_commit_id <> main.head_commit_id`, retorna **`409 STALE_POST_APPROVAL_COMMIT`** até que o responsável conclua o **Merge Assistido (`resolvedContent`)**.

#### Atividade M5.3 — Workbench de Roteiros, Comparador Split & Timeline de Commits Pós-Aprovação
> **Pedido que ocasionou esta atividade:** *"no estúdio editar textos para roteiros com experiência estilo GitHub"* (`D3`–`D5`, `P1-A`, `P4-A`, `P6-A`).

**O que será feito:**
- Criar `StudioScriptWorkbench.tsx` (árvore multi-arquivo, lista de branches com badge `main 🔒` / `open` / `merged`, preview `StudioSafeMarkdownView`, contador de palavras + tempo estimado de fala, hover de linha com comentário + sugestão inline aplicável em 1 clique).
- Criar `StudioBranchCompareModal.tsx` (Diff Unified/Split + **Merge Assistido lado a lado** quando houver conflito na `main` ou em commit pós-aprovação *stale*).
- Criar `StudioPostApprovalCommitCard.tsx` e `StudioRevisionHistoryDrawer.tsx`.

---

### Módulo 6 — Criação Visual (Lock `409`), Pins Clicáveis, Revisão & Publicação Server-Side (`P7-A`)

#### Atividade M6.1 — Canvas Colaborativo com Lock Otimista (`409`), Roteiro por Branch & Pins Clicáveis
> **Pedido que ocasionou esta atividade:** *"fase de criação e comentários até aprovação com pins clicáveis e proteção contra sobrescrita no Canvas"* (`D6` + Correções `2.3`, `2.4`).

**O que será feito:**
- Atualizar [StudioWorkspaceView.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioWorkspaceView.tsx#L40-L120) e [StudioTopActionBar.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioTopActionBar.tsx#L22-L58):
  - `saveProjectCanvasAction({ projectId, expectedCanvasVersion, ... })` com tratamento de **`409 Conflict`** (pausa autosave remoto, mantém cópia segura no IndexedDB e oferece recarregar, salvar em slot privado ou sobrescrever) e bloqueio **`423 Locked`** quando `phase = 'aprovado'`.
  - Drawer **"Roteiro"** com seletor dinâmico de branch (lendo qualquer branch de `roteiro.md` e inserindo trechos no slide em 1 clique).
  - Modo **"📌 Pin no Slide"** clicável `(x, y)` criando comentário visual em `StudioCanvasPinOverlay.tsx`.

#### Atividade M6.2 — Tela de Revisão, Trava Server-Side em `vault-save`/HUB & Promoção de Demandas
> **Pedido que ocasionou esta atividade:** *"só o responsável aprova post/roteiro... formalizar trava `P7-A` no backend e auditoria de override"* (`D2`, `D9`, `P7-A` + Correção `1.4`).

**O que será feito:**
- Criar `StudioReviewApprovalView.tsx` (slides com pins, resumo de branches/commits, card de Alçada de Aprovação, botões **Aprovar**, **Solicitar Alterações** escolhendo `Criação` vs. `Elaboração`, **Reabrir** e **Arquivar**).
- Atualizar [src/app/api/studio/vault-save/route.ts](file:///home/stangorlini/Aurtistic/src/app/api/studio/vault-save/route.ts#L6-L136): validar no Postgres se o `projectId` está em `phase = 'aprovado'` ao salvar em `studio/prontos` (ou exigir override de Owner/Admin + `overrideReason`) e gravar em `studio_publish_audit_log`.
- Criar `src/app/api/studio/publish-authorize/route.ts` para validar e emitir `publishToken` HMAC de 5 minutos antes de enviar o `postMessage` ao HUB em [StudioPublishModal.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/studio/StudioPublishModal.tsx#L118-L230), além de preencher a legenda com `legenda.md`.
- Atualizar [OrganizationRequestsPanel.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/OrganizationRequestsPanel.tsx#L14-L80) com botão **"Transformar em Projeto no Studio"**.

---

### Módulo 7 — Studio Pessoal, Embed, Testes SQL/RLS & Verificação Final

#### Atividade M7.1 — Compatibilidade com Studio Pessoal e Embed do HUB
> **Pedido que ocasionou esta atividade:** *"Studio Pessoal sem hierarquia; Embed com fluxo completo da organização"* (`D10`).

**O que será feito:**
- Garantir compatibilidade contínua em [LabDivWorkspaceClient.tsx](file:///home/stangorlini/Aurtistic/src/components/organizacoes/LabDivWorkspaceClient.tsx#L552-L560) (`scope="personal"`) e [embed/studio/page.tsx](file:///home/stangorlini/Aurtistic/src/app/embed/studio/page.tsx#L124-L139).

#### Atividade M7.2 — Testes Unitários + Testes Reais de SQL/RLS no PostgreSQL
> **Pedido que ocasionou esta atividade:** *"testes de integração que validem triggers `SECURITY DEFINER` e políticas RLS diretamente contra o Postgres"* (Correção `1.8`).

**O que será feito:**
- Criar testes Node unitários/contrato:
  - `tests/test_studio_diff_engine.mjs` (LCS diff, split rows, 3-way merge, sugestão inline).
  - `tests/test_studio_hierarchy_permissions.mjs` (precedência completa, lock 409 Canvas, máquina de estados).
  - `tests/test_studio_branches_and_approvals.mjs` (branches por arquivo, pós-aprovação stale 409, override P7-A).
- Criar testes reais contra Postgres (`BEGIN ... ROLLBACK` via `psql "$DATABASE_URL"` simulando `authenticated` e `request.jwt.claims`):
  - `tests/sql/test_studio_rls_and_triggers.sql` + `tests/test_studio_postgres_rls.mjs`.
- Reexecutar `node tests/test_organization_scope_filtering.mjs`.

#### Atividade M7.3 — Build, Lint, Typecheck & Memória Curta do Projeto
> **Pedido que ocasionou esta atividade:** *"validação técnica obrigatória do projeto Aurtistic"*.

**O que será feito:**
- Executar `npm run verify:silent` ao término de cada módulo.
- Executar `npm run verify:full` e atualizar `.context/ACTIVE_STATE.md` ao concluir o Módulo 7.

---

## 5. Preview Interativo 100% V2

O protótipo HTML foi reescrito sem bugs e com todas as correções da V2 em [studio_lifecycle_preview.html](file:///home/stangorlini/.gemini/antigravity/brain/0c83effa-1b4c-41c1-92dd-64c0991d01bf/studio_lifecycle_preview.html), incluindo `:root` fallback, tema claro/escuro, escape seguro anti-XSS, diff LCS real Unified/Split, multi-projeto no Kanban/Lista, Merge Assistido 3-way com trava pós-merge, dropdown de branch funcional no Canvas + simulação de conflito `409`, edição/promoção/supervisão de rascunhos com notificação de feedback ao autor, regressão de fases, histórico de homologações e gestão completa de cargos/subequipes/transferência de Owner.
