// server-datashow.js - Express server with Claude API endpoint
const express = require('express');
const path = require('path');
const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args)); // fallback for older Node

const app = express();
const PORT = process.env.PORT || 3000;

// Serve static assets from the public folder
app.use(express.static(path.join(__dirname, 'public')));

// Endpoint to get questions from Anthropic Claude (via FreeLLMAPI local instance)
app.get('/api/questions', async (req, res) => {
  try {
    const response = await fetch('http://127.0.0.1:3001/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-5',
        messages: [{ role: 'user', content: `Gere 5 perguntas de múltipla escolha sobre o conceito SOLID em programação. Cada pergunta deve ter exatamente 3 opções e indicar o índice da opção correta (0, 1 ou 2). Retorne o resultado como JSON no seguinte formato:\n{\"gameTitle\": \"Leitura Datashow\", \"questions\": [ {\"id\":1, \"text\":\"...\", \"options\":[\"...\",\"...\",\"...\"], \"correctAnswer\":0 }, ... ] }` }],
        max_tokens: 1024,
        temperature: 0.2
      })
    });
    const data = await response.json();
    // Claude returns {choices:[{message:{content:...}}]}
    const content = data.choices?.[0]?.message?.content?.trim();
    const json = JSON.parse(content);
    res.json(json);
  } catch (err) {
    console.error('Claude API error:', err);
    res.status(500).json({ gameTitle: 'Leitura Datashow', questions: [] });
  }
});

app.get('/', (req, res) => {
  // Redirect to the landing page of the portal if needed
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`🚀 Server listening on http://localhost:${PORT}`);
});


