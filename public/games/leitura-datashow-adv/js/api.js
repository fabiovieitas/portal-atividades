// api.js – fetch words (questions) with theme for advanced version
export async function fetchGameData(theme = 'geral') {
  try {
    const response = await fetch(`/api/questions?theme=${encodeURIComponent(theme)}`);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } catch (err) {
    console.error('Failed to load game data from Claude API:', err);
    return { gameTitle: 'Leitura Datashow', questions: [] };
  }
}

