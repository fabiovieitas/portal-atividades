// app.js – Leitura Coletiva Avançada
import { fetchGameData } from './api.js';

let words = [];
let current = 0;
let timerId = null;
let DISPLAY_MS = 2000; // default, will be set from UI
let startTime = 0;

const startSession = async () => {
  // Get UI settings
  const theme = document.getElementById('theme-select').value;
  const speed = parseInt(document.getElementById('speed-range').value, 10);
  DISPLAY_MS = speed;
  document.getElementById('speed-value').textContent = speed;

  // UI preparation
  document.getElementById('start-btn').disabled = true;
  document.getElementById('setup').classList.add('hidden');
  document.getElementById('play').classList.remove('hidden');
  document.getElementById('progress-fill').style.width = '0%';
  document.getElementById('counter').textContent = `0/0`;

  // Load words from Claude
  const data = await fetchGameData(theme);
  words = data.questions.map(q => ({ text: q.text, image: q.image || '' }));
  if (!words.length) {
    alert('Nenhuma palavra encontrada.');
    resetUI();
    return;
  }
  document.getElementById('counter').textContent = `0/${words.length}`;
  current = 0;
  startTime = performance.now();
  nextWord();
};

const resetUI = () => {
  document.getElementById('start-btn').disabled = false;
  document.getElementById('setup').classList.remove('hidden');
  document.getElementById('play').classList.add('hidden');
  document.getElementById('summary').classList.add('hidden');
};

const speak = (txt) => {
  const utter = new SpeechSynthesisUtterance(txt);
  utter.lang = 'pt-BR';
  speechSynthesis.speak(utter);
};

const showWord = (wordObj) => {
  const wordEl = document.getElementById('word-display');
  const imgEl = document.getElementById('word-img');
  wordEl.textContent = wordObj.text;
  if (wordObj.image) {
    imgEl.src = wordObj.image;
    imgEl.alt = `Imagem de ${wordObj.text}`;
    imgEl.classList.remove('hidden');
  } else {
    imgEl.classList.add('hidden');
  }
  document.getElementById('word-container').classList.remove('hidden');
  speak(wordObj.text);
};

const hideWord = () => {
  document.getElementById('word-container').classList.add('hidden');
};

const updateProgress = () => {
  const fill = document.getElementById('progress-fill');
  fill.style.width = `${(current / words.length) * 100}%`;
  document.getElementById('counter').textContent = `${current}/${words.length}`;
};

const finishSession = () => {
  const elapsedMs = performance.now() - startTime;
  const wpm = Math.round(words.length / (elapsedMs / 60000));
  document.getElementById('play').classList.add('hidden');
  document.getElementById('summary').classList.remove('hidden');
  const summary = document.getElementById('summary-text');
  summary.innerHTML = `Tempo total: <strong>${(elapsedMs/1000).toFixed(1)} s</strong><br/>Palavras por minuto (WPM): <strong>${wpm}</strong>`;
};

const nextWord = () => {
  if (current >= words.length) {
    finishSession();
    return;
  }
  const wordObj = words[current];
  showWord(wordObj);
  timerId = setTimeout(() => {
    hideWord();
    current++;
    updateProgress();
    nextWord();
  }, DISPLAY_MS);
};

// UI bindings
document.getElementById('speed-range').addEventListener('input', (e) => {
  document.getElementById('speed-value').textContent = e.target.value;
});

document.getElementById('start-btn').addEventListener('click', startSession);

document.getElementById('restart-btn').addEventListener('click', () => {
  resetUI();
});

