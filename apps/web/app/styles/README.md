# Organização de estilos do front

`globals.css` é apenas o ponto de entrada. Ele importa estas folhas na ordem de cascata necessária para preservar a interface atual.

- `foundation.css`: tokens, reset, tipografia e layout base.
- `app-shell.css`: sidebar, workspace e elementos compartilhados do shell autenticado.
- `dashboard.css`: dashboard analítico atual.
- `pipeline-legacy.css` e `pipeline-controls.css`: kanban, filtros e navegação de etapas.
- `conversations.css` e `conversations-modern.css`: chat e caixa de entrada.
- `settings.css`: configurações, requisitos e formulários administrativos.
- `theme.css`: variações do modo escuro.
- `refinements.css`: drawer e ajustes mais recentes de escala/serviços.

Os arquivos `*-legacy.css` e `*-compat.css` concentram regras anteriores ainda usadas pela interface. Ao modificar uma tela, mova suas regras para o arquivo do domínio correspondente e remova a regra compatível quando ela deixar de ser necessária. Não adicione regras de tela diretamente em `globals.css`.
