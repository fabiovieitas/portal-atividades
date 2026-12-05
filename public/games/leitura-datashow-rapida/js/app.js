// app.js – Leitura Coletiva Rápida
import { fetchGameData } from './api.js';

let words = [];
let current = 0;
let timerId = null;
let DISPLAY_MS = 2000; // tempo padrão de exibição de cada palavra
let startTime = 0;

const start = async () => {
  // captura configurações do UI
  const theme = document.getElementById('theme-select').value;
  const speed = parseInt(document.getElementById('speed-range').value, 10);
  DISPLAY_MS = speed; // atualiza tempo de exibição
  document.getElementById('speed-value').textContent = speed;

  document.getElementById('start-btn').disabled = true;
  const data = await fetchGameData(theme);
  words = data.questions.map(q => q.text);
  if (!words.length) {
    alert('Nenhuma palavra encontrada.');
    document.getElementById('start-btn').disabled = false;
    return;
  }
  // reset progress UI
  document.getElementById('counter').textContent = `0/${words.length}`;
  document.getElementById('progress-fill').style.width = '0%';
  current = 0;
  startTime = performance.now();
  nextWord();
};

const speak = (txt) => {
  const utter = new SpeechSynthesisUtterance(txt);
  utter.lang = 'pt-BR';
  speechSynthesis.speak(utter);
};

const showWord = (word) => {
  const el = document.getElementById('word-display');
  el.textContent = word;
  el.classList.remove('hidden');
  speak(word);
};

const hideWord = () => {
  document.getElementById('word-display').classList.add('hidden');
};

const updateProgress = () => {
  const fill = document.getElementById('progress-fill');
  fill.style.width = `${(current / words.length) * 100}%`;
  document.getElementById('counter').textContent = `${current}/${words.length}`;
};

const finish = () => {
  const elapsedMs = performance.now() - startTime;
  const wpm = Math.round((words.length / (elapsedMs / 60000)));
  alert(`Leitura concluída!\nTempo total: ${(elapsedMs/1000).toFixed(1)} s\nPalavras por minuto (WPM): ${wpm}`);
  document.getElementById('start-btn').disabled = false;
};

const nextWord = () => {
  if (current >= words.length) {
    finish();
    return;
  }
  const word = words[current];
  showWord(word);
  timerId = setTimeout(() => {
    hideWord();
    current++;
    updateProgress();
    nextWord();
  }, DISPLAY_MS);
};

// Atualiza valor exibido ao mover o slider (sem precisar iniciar)
document.getElementById('speed-range').addEventListener('input', (e) => {
  document.getElementById('speed-value').textContent = e.target.value;
});

document.getElementById('start-btn').addEventListener('click', start);

