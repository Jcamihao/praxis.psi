# Prompt de telas (para o Claude Design)

Arquivo vivo. O agente de código faz só o BACK do praxis.psi. Toda mudança que precisar de tela nova, página, rota de front, botão ou alteração visual entra aqui, com o que o back já entrega. O dono copia o bloco da feature e manda ao Claude Design. Atualizar a cada task com efeito no front.

## Contexto fixo (vale para toda tela)
- Front: Angular 20, componentes standalone, Signals, zoneless. Pasta `frontend/`.
- Visual: `docs/DESIGN-SYSTEM.md` e `frontend/src/styles/tokens.scss`. Paleta híbrida da marca praxis: neutros claros, menu preto `#0B0B0C`, azul `#38B6FF` só em ação. Texto sobre o azul é SEMPRE preto (branco reprova contraste). Fonte Red Hat Display e Red Hat Text auto-hospedadas. Ícones Lucide por npm. Nada de CDN.
- Sigilo: nunca pôr texto clínico em URL, storage do navegador, console ou log. Nada de `innerHTML`. Sessão em cookie httpOnly com CSRF.
- Telas do app (psicólogo) usam a skill `impeccable`. Telas públicas do paciente: simples, celular primeiro, sem login, sem dado do psicólogo exposto.
- Estados obrigatórios em toda tela: carregando, vazio, erro (inclui 503 "muita demanda"), sucesso.
- Acessibilidade: contraste AA, foco visível, alvo de toque grande no celular.

## Como cada feature entra aqui
Para cada feature: status do back, rotas disponíveis (método, caminho, corpo, respostas, erros), telas/botões novos, estados, regras de acesso (quem vê) e o que NÃO mostrar.

---

## 80. Passaporte do Paciente
**Status do back:** NÃO feito. Contrato de rotas ainda não definido (será preenchido aqui quando o spec fechar).
**Telas previstas (rascunho de intenção, sujeito ao contrato):**
1. Paciente (pública, celular, sem login): formulário de triagem pré-sessão aberto por link de uso único. Estados: link válido, link expirado ou já usado, enviado com sucesso.
2. Psicólogo (app): botão "Enviar passaporte" na ficha do paciente (gera o link para copiar) e cartão "Resumo pré-sessão" na ficha, com o que o paciente respondeu e a data.
**Não mostrar:** o link completo em listas ou logs; respostas fora da ficha do paciente certo.
