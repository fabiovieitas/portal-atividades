# Diretrizes de Idioma e ComunicaÃ§Ã£o (pt-BR)

## ComunicaÃ§Ã£o e Respostas
- Responda sempre em PortuguÃªs do Brasil (pt-BR).
- Todas as explicaÃ§Ãµes, resumos, anÃ¡lises, planos de aÃ§Ã£o, perguntas interativas e enquetes de mÃºltipla escolha (incluindo o enunciado e todas as opÃ§Ãµes de resposta) devem ser estritamente redigidos em PortuguÃªs do Brasil (pt-BR).

## CÃ³digo, ComentÃ¡rios e DocumentaÃ§Ã£o
- ComentÃ¡rios de cÃ³digo, docstrings e documentaÃ§Ã£o tÃ©cnica (como READMEs, tutoriais e notas de versÃ£o) devem ser em PortuguÃªs do Brasil (pt-BR), a menos que haja convenÃ§Ã£o contrÃ¡ria explÃ­cita no projeto.
- Mensagens de commit e descriÃ§Ãµes de tarefas devem ser em PortuguÃªs do Brasil.
- Mantenha a nomenclatura tÃ©cnica padrÃ£o de cÃ³digo (nomes de variÃ¡veis, funÃ§Ãµes e bibliotecas) em inglÃªs ou conforme a convenÃ§Ã£o do projeto, mantendo os comentÃ¡rios e explicaÃ§Ãµes em portuguÃªs.

---

# Regra de GestÃ£o de Cota: OrquestraÃ§Ã£o Gemini + ExecuÃ§Ã£o FreeLLMAPI (Cota R$ 0)

## 1. PrincÃ­pio Fundamental de Cota
- **Cota do Gemini (Antigravity):** Usada **ESTRITAMENTE** para receber a requisiÃ§Ã£o inicial do usuÃ¡rio, entender o contexto, planejar, orquestrar os passos e responder ao usuÃ¡rio no chat.
- **Cota do FreeLLMAPI:** **TODO** o trabalho pesado, geraÃ§Ã£o contÃ­nua de conteÃºdo, execuÃ§Ã£o dos Squads multi-agente (CrewAI), processamento em lote, chamadas de inferÃªncia de cÃ³digo, Ã¡udio, STL, scraping e refatoraÃ§Ãµes deve ser delegado e executado **EXCLUSIVAMENTE via FreeLLMAPI local** (`http://127.0.0.1:3001` / `http://127.0.0.1:3001/v1`).
- Jamais gaste a cota direta do Gemini em tarefas executÃ¡veis em lote ou agentes de trabalho pesado que possam rodar no FreeLLMAPI.

## 2. ConfiguraÃ§Ãµes de ConexÃ£o com FreeLLMAPI
- **URL Base:** `http://127.0.0.1:3001/v1` (ou `http://127.0.0.1:3001`)
- **API Key Unificada:** Carregar da variável de ambiente `FREELLMAPI_KEY` definida no arquivo `.env` (nunca expor em texto puro no repositório).
- **VariÃ¡veis de Ambiente:** Sempre carregar de `server/.env` ou usar `os.getenv("FREELLMAPI_URL")` e `os.getenv("FREELLMAPI_KEY")`.

## 3. PadrÃ£o para CriaÃ§Ã£o e ExecuÃ§Ã£o de Squads
- Sempre que criar ou executar scripts multi-agente (CrewAI, autÃ´nomos ou customizados):
  1. Configurar os agentes para utilizarem o `LLM(model=..., base_url=FREELLM_URL, api_key=FREELLM_KEY)`.
  2. Testar a conexÃ£o do FreeLLMAPI antes do disparo dos agentes.
  3. Garantir o aproveitamento do roteamento inteligente e failover automÃ¡tico do FreeLLMAPI (Claude Sonnet, DeepSeek, Qwen, Gemini Free, Groq).



