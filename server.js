require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const compression = require('compression');
const bodyParser = require('body-parser');
const path = require('path');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcrypt');
const QRCode = require('qrcode');
const fs = require('fs');
const crypto = require('crypto');

const dbHelper = require('./db');
const { EXTERNAL_RESOURCES, OLD_ROUTES_TO_GUIDE } = require('./external_resources');

// Jogos de terceiros viram "recurso externo" (página-guia + link oficial). Não aparecem como atividade do site.
const isExternalOrHiddenActivity = (a) => {
  const u = (a && a.activity_url ? String(a.activity_url) : '').toLowerCase();
  return Object.keys(OLD_ROUTES_TO_GUIDE).some(sl => u.includes('/' + sl));
};
const SAFE_ICON = '/img/recursos/atividade-lab.svg';
const sanitizeActivityIcon = (a) => {
  const ic = String((a && a.icon_url) || '');
  if (/tuxmath\.org|akinator|gartic|\/games\/pou|covers\/(brincando|arie|chapeuzinho|capitao|caca|tabuada)/i.test(ic)) return { ...a, icon_url: SAFE_ICON };
  return a;
};
const THIRD_PARTY_NEWS_RE = /akinator|gartic|pou online|tux math|ari[eê] ?(colorir|[123])|brincando com ari|chapeuzinho e o enigma|capit[aã]o alberto|ca[cç]a-palavras tem[aá]tico|tabuada - o ch[aã]o/i;
const isThirdPartyNews = (n) => THIRD_PARTY_NEWS_RE.test(String((n && n.title) || '')) ||
  Object.keys(OLD_ROUTES_TO_GUIDE).some(sl => String((n && n.activity_url) || '').toLowerCase().includes(sl));
const guideForText = (t) => {
  t = String(t || '').toLowerCase();
  if (t.includes('akinator')) return 'akinator';
  if (t.includes('gartic')) return 'gartic';
  if (t.includes('tux')) return 'tux-math';
  if (t.includes('pou')) return 'pou';
  return 'serie-arie';
};
const _getActivitiesOrig = dbHelper.getActivities.bind(dbHelper);
dbHelper.getActivities = async (opts = {}) => {
  const rows = await _getActivitiesOrig(opts);
  if (opts && opts.adminMode) return rows;
  return (rows || []).filter(a => !isExternalOrHiddenActivity(a)).map(sanitizeActivityIcon);
};
const sanitizeNewsImage = (n) => {
  if (!n) return n;
  const im = String(n.image_url || '');
  if (/tuxmath\.org|akinator|gartic|scratch\.mit\.edu|\/games\/pou|covers\/(brincando|arie|chapeuzinho|capitao|caca|tabuada)/i.test(im)) {
    return { ...n, image_url: SAFE_ICON };
  }
  return n;
};
const _getNewsOrig = dbHelper.getNews.bind(dbHelper);
dbHelper.getNews = async (...args) => ((await _getNewsOrig(...args)) || []).filter(n => !isThirdPartyNews(n)).map(sanitizeNewsImage);
const _getSingleNewsOrig = dbHelper.getSingleNews.bind(dbHelper);
dbHelper.getSingleNews = async (...args) => sanitizeNewsImage(await _getSingleNewsOrig(...args));

const mailService = require('./mailService');
// Supabase fully decommissioned. All operations run via Turso Cloud (libsql).
// Ninja Math v2.6 - Calibrated 50min Belts, Safe Distractor Loop (No-Freeze), Ultra-Easy 1st Grade Math (1-10)
// Datashow v8.3 pro redesign with auto-speed and distinct colored syllables
const supabase = null;

const app = express();

// Cabeçalhos de segurança HTTP (sem bloquear scripts inline das views EJS)
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

// Proteção contra força bruta em rotas de login e verificação de PIN
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutos
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.' }
});
app.use(['/admin/login', '/professor/login', '/professor/register', '/professor/esqueci-senha', '/professor/recuperar-senha', '/api/students/verify-pin'], authLimiter);

// Enable Gzip/Brotli compression (Item 2 - Level 6 otimizado para tablets)
app.use(compression({
  level: 6,
  threshold: 1024,
  filter: (req, res) => {
    if (req.headers['x-no-compression']) return false;
    return compression.filter(req, res);
  }
}));

// Redirecionamento canônico 301 para domínio raiz (elimina duplicação www vs non-www no AdSense)
app.use((req, res, next) => {
  const host = (req.headers.host || '').toLowerCase();
  if (host.startsWith('www.')) {
    return res.redirect(301, `https://${host.replace(/^www\./, '')}${req.originalUrl}`);
  }
  next();
});

// Evita que o Googlebot/AdSense indexe rotas internas sem conteúdo editorial como "conteúdo de baixo valor"
const NOINDEX_PREFIXES = [
  '/admin', '/professor', '/aluno', '/simulado', '/pesquisa', '/qr',
  '/api', '/downloads', '/games', '/pad', '/p/', '/imprimir_qrcodes_a4', '/folha_a4_',
  '/login', '/prova', '/atividades/simulado'
];

// Classificação de atividades: apenas Jogos Autorais Lab Kids permanecem index, follow no sitemap
const AUTHORIAL_ACTIVITY_SLUGS = [
  'ninja-math',
  'cyber-bot',
  'fabrica-de-silabas',
  'detetive-ortografia',
  'segue-o-ritmo',
  'level-up',
  'labirinto-tabuada',
  'escape-room-lab',
  'carta-enigmatica',
  'leitura-datashow'
];

const THIRD_PARTY_ACTIVITY_SLUGS = new Set([
  'pou-online',
  'akinator',
  'gartic',
  'tux-math',
  'brincando-com-arie-1',
  'brincando-com-arie-2',
  'brincando-com-arie-3',
  'arie-colorir',
  'chapeuzinho-enigma',
  'capitao-alberto-farao',
  'caca-palavras-temas',
  'tabuada-chao-e-lava',
  'tinkercad',
  'laboratorio-de-circuitos',
  'scratch',
  'code-org'
]);

const REMOVED_ACTIVITY_SLUGS = new Set([
  'habitos-de-higiene',
  'habitos-higiene',
  'material-dourado',
  'desafio-adicao'
]);

app.use((req, res, next) => {
  if (req.path === '/p' || NOINDEX_PREFIXES.some(prefix => req.path.startsWith(prefix))) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

// Decide centralmente se a rota atual pode exibir anúncios (política AdSense + público infantil)
const NO_ADS_PREFIXES = [
  '/recursos', '/creditos-e-licencas', '/atividade/', '/atividades/tux-math',
  '/aluno', '/professor', '/admin', '/simulado', '/prova', '/certificado',
  '/pad', '/p/', '/qr', '/games', '/pesquisa', '/login', '/api'
];
app.use((req, res, next) => {
  res.locals.externalResources = EXTERNAL_RESOURCES;
  next();
});
app.use((req, res, next) => {
  res.locals.showAds = req.path !== '/p' && !NO_ADS_PREFIXES.some(p => req.path.startsWith(p));
  // Canonical absoluto sem query string para todas as views
  const cleanPath = req.path.replace(/\/+$/, '') || '/';
  res.locals.canonical = 'https://labkids.online' + cleanPath;

  // Define diretiva padrão de indexação por rota
  if (req.path === '/p' || NOINDEX_PREFIXES.some(prefix => req.path.startsWith(prefix))) {
    res.locals.robotsMeta = 'noindex, nofollow';
  } else if (cleanPath.startsWith('/atividades/')) {
    const slug = cleanPath.slice('/atividades/'.length).toLowerCase();
    if (THIRD_PARTY_ACTIVITY_SLUGS.has(slug) || /tinkercad|scratch|code-org|simulado/.test(slug)) {
      res.locals.robotsMeta = 'noindex, follow';
    } else {
      res.locals.robotsMeta = 'index, follow';
    }
  } else {
    res.locals.robotsMeta = 'index, follow';
  }
  next();
});

// CORS restrito a allowlist apenas nas rotas de API
const ALLOWED_CORS_ORIGINS = ['https://labkids.online', 'http://localhost:3000'];
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_CORS_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  next();
});

// Middleware
app.use(bodyParser.urlencoded({ extended: true, limit: '15mb' }));
app.use(express.json({ limit: '15mb' }));
app.get(['/ads.txt', '/ads.txt/'], (req, res) => {
  const rawPubId = process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531';
  const pubId = rawPubId.replace(/^ca-/, '');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(`google.com, ${pubId}, DIRECT, f08c47fec0942fa0\n`);
});
app.get('/robots.txt', (req, res) => {

  res.type('text/plain');
  res.sendFile(path.join(__dirname, 'public', 'robots.txt'));
});

// Sitemap XML dinâmico (fonte única: páginas institucionais + atividades ativas + blog)
const SITEMAP_STATIC_URLS = [
  { loc: '/', priority: '1.0', changefreq: 'daily' },
  { loc: '/noticias', priority: '0.9', changefreq: 'daily' },
  { loc: '/guia-bncc', priority: '0.8', changefreq: 'monthly' },
  { loc: '/creditos-e-licencas', priority: '0.3', changefreq: 'yearly' },
  ...EXTERNAL_RESOURCES.map(r => ({ loc: '/recursos/' + r.slug, priority: '0.5', changefreq: 'monthly' })),
  { loc: '/sobre', priority: '0.6', changefreq: 'monthly' },
  { loc: '/contato', priority: '0.5', changefreq: 'monthly' },
  { loc: '/privacidade', priority: '0.4', changefreq: 'yearly' },
  { loc: '/termos', priority: '0.4', changefreq: 'yearly' },
  { loc: '/cookies', priority: '0.4', changefreq: 'yearly' }
];
const SITEMAP_ACTIVITY_SLUGS = AUTHORIAL_ACTIVITY_SLUGS;

app.get('/sitemap.xml', async (req, res) => {
  try {
    const today = new Date().toISOString().split('T')[0];
    const urls = [];

    for (const item of SITEMAP_STATIC_URLS) {
      urls.push(`  <url><loc>https://labkids.online${item.loc}</loc><lastmod>${today}</lastmod><changefreq>${item.changefreq}</changefreq><priority>${item.priority}</priority></url>`);
    }

    const seenActivityPaths = new Set();
    for (const slug of SITEMAP_ACTIVITY_SLUGS) {
      const activityPath = `/atividades/${slug}`;
      seenActivityPaths.add(activityPath);
      urls.push(`  <url><loc>https://labkids.online${activityPath}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`);
    }

    try {
      const activities = await dbHelper.getActivities({});
      if (Array.isArray(activities)) {
        for (const act of activities) {
          if (act.activity_url && act.activity_url.startsWith('/atividades/')) {
            const cleanActPath = act.activity_url.replace(/\/+$/, '');
            const actSlug = cleanActPath.slice('/atividades/'.length).toLowerCase();
            if (
              THIRD_PARTY_ACTIVITY_SLUGS.has(actSlug) ||
              REMOVED_ACTIVITY_SLUGS.has(actSlug) ||
              actSlug.includes('simulado') ||
              /tinkercad|scratch|code-org/.test(actSlug)
            ) {
              continue;
            }
            if (!seenActivityPaths.has(cleanActPath)) {
              seenActivityPaths.add(cleanActPath);
              urls.push(`  <url><loc>https://labkids.online${cleanActPath}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>`);
            }
          }
        }
      }
    } catch (e) {
      console.error('[Sitemap] Erro ao carregar atividades dinâmicas:', e.message);
    }

    try {
      const posts = await dbHelper.getNews();
      if (Array.isArray(posts)) {
        for (const post of posts) {
          if (String(post.id) === '46') continue;
          const lastmod = (post.published_at || post.updated_at || post.created_at || today).toString().slice(0, 10);
          urls.push(`  <url><loc>https://labkids.online/noticia/${post.id}</loc><lastmod>${lastmod}</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>`);
        }
      }
    } catch (e) {
      console.error('[Sitemap] Erro ao carregar posts do blog:', e.message);
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(xml);
  } catch (err) {
    res.status(500).type('text/plain').send('Erro ao gerar sitemap');
  }
});
app.get('/manifest.json', (req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, 'public', 'manifest.json'));
});

app.get('/sw.js', (req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, 'public', 'sw.js'));
});

// Pipeline de Imagens WebP automático com content-negotiation (Item 1)
app.use((req, res, next) => {
  const accept = req.headers.accept || '';
  if (accept.includes('image/webp') && req.path.match(/\.(jpe?g|png)$/i)) {
    const webpPath = path.join(__dirname, 'public', req.path.replace(/\.(jpe?g|png)$/i, '.webp'));
    if (fs.existsSync(webpPath)) {
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Vary', 'Accept');
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      return res.sendFile(webpPath);
    }
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('manifest.json') || filePath.endsWith('sw.js') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else {
      // Cache imutável de 30 dias com ETag para carregamento instantâneo em tablets
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    }
  },
  etag: true,
  maxAge: '30d'
}));

// ============================================================================
// MÓDULO PESQUISA & MONITOR DE PREÇOS (pesquisa.labkids.online & /pesquisa)
// ============================================================================
app.use((req, res, next) => {
  const host = (req.headers.host || '').toLowerCase();
  if (host.startsWith('pesquisa.') && req.path === '/') {
    return res.render('pesquisa');
  }
  next();
});

app.get('/pesquisa/admin', (req, res) => {
  res.render('pesquisa_admin');
});


app.get('/pesquisa/go', (req, res) => {
  const targetUrl = req.query.url;
  if (!targetUrl) return res.redirect('/pesquisa');

  let meliTool = '34127116';
  let meliWord = 'fabiovmarques';
  let shopeeTag = '';

  try {
    if (fs.existsSync(AFFILIATE_FILE_PATH)) {
      const aff = JSON.parse(fs.readFileSync(AFFILIATE_FILE_PATH, 'utf-8'));
      if (aff.meli_tool) meliTool = aff.meli_tool;
      if (aff.meli_word) meliWord = aff.meli_word;
      if (aff.shopee_tag) shopeeTag = aff.shopee_tag;
    }
  } catch (e) {}

  try {
    const u = new URL(targetUrl);
    const isMeli = u.hostname.includes('mercadolivre.com') || u.hostname.includes('mercadolibre.com');
    const isShopee = u.hostname.includes('shopee.com');

    if (isMeli) {
      u.searchParams.set('matt_tool', meliTool);
      u.searchParams.set('matt_word', meliWord);
      u.searchParams.set('tracking_id', meliTool);
      u.searchParams.set('forceInApp', 'true');
      return res.redirect(302, u.toString());
    }
    if (isShopee && shopeeTag) {
      u.searchParams.set('af_siteid', shopeeTag);
      u.searchParams.set('af_sub_siteid', 'labkids');
      return res.redirect(302, u.toString());
    }
    return res.redirect(302, targetUrl);
  } catch (e) {
    return res.redirect(302, targetUrl);
  }
});

app.get('/pesquisa', (req, res) => {
  res.render('pesquisa');
});

// APIs para o painel web de preços
const PESQUISA_DIR = path.join(__dirname, 'pesquisa_bot');
const CONFIG_FILE_PATH = path.join(PESQUISA_DIR, 'config.json');
const HISTORICO_FILE_PATH = path.join(PESQUISA_DIR, 'historico_precos.csv');

const AFFILIATE_FILE_PATH = path.join(PESQUISA_DIR, 'affiliate_config.json');

app.get('/api/pesquisa/afiliados', (req, res) => {
  try {
    if (fs.existsSync(AFFILIATE_FILE_PATH)) {
      return res.json(JSON.parse(fs.readFileSync(AFFILIATE_FILE_PATH, 'utf-8')));
    }
    res.json({ meli_tool: '34127116', meli_word: 'fabiovmarques', meli_tag: '34127116', shopee_tag: '' });
  } catch (e) {
    res.json({ meli_tool: '34127116', meli_word: 'fabiovmarques', meli_tag: '34127116', shopee_tag: '' });
  }
});

app.post('/api/pesquisa/afiliados', (req, res) => {
  try {
    const { meli_tag, shopee_tag } = req.body;
    const data = { meli_tag: (meli_tag || '').trim(), shopee_tag: (shopee_tag || '').trim() };
    if (!fs.existsSync(PESQUISA_DIR)) fs.mkdirSync(PESQUISA_DIR, { recursive: true });
    fs.writeFileSync(AFFILIATE_FILE_PATH, JSON.stringify(data, null, 2), 'utf-8');
    res.json({ success: true, ...data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/pesquisa/admin/verificar-pin', (req, res) => {
  const { pin } = req.body;
  const adminPin = process.env.ADMIN_PIN || 'labkids2026';
  if (pin && pin.trim() === adminPin.trim()) {
    return res.json({ success: true, role: 'admin' });
  }
  return res.status(401).json({ success: false, error: 'PIN incorreto' });
});

app.get('/api/pesquisa/config', (req, res) => {
  try {
    const publicPath = path.join(__dirname, 'public', 'pesquisa', 'config.json');
    const target = fs.existsSync(CONFIG_FILE_PATH) ? CONFIG_FILE_PATH : publicPath;
    if (fs.existsSync(target)) {
      return res.json(JSON.parse(fs.readFileSync(target, 'utf-8')));
    }
    res.json({ produtos: [] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


app.post('/api/pesquisa/excluir-alerta', (req, res) => {
  try {
    const { id, nome_produto } = req.body;
    const publicPath = path.join(__dirname, 'public', 'pesquisa', 'config.json');
    const target = fs.existsSync(CONFIG_FILE_PATH) ? CONFIG_FILE_PATH : publicPath;
    
    if (fs.existsSync(target)) {
      let cfg = JSON.parse(fs.readFileSync(target, 'utf-8'));
      const initialCount = (cfg.produtos || []).length;
      cfg.produtos = (cfg.produtos || []).filter(p => {
        if (id && p.id && String(p.id).trim() === String(id).trim()) return false;
        if (nome_produto && p.nome_produto && p.nome_produto.trim().toLowerCase() === nome_produto.trim().toLowerCase()) return false;
        return true;
      });

      if (fs.existsSync(CONFIG_FILE_PATH)) fs.writeFileSync(CONFIG_FILE_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
      if (fs.existsSync(publicPath)) fs.writeFileSync(publicPath, JSON.stringify(cfg, null, 2), 'utf-8');
      return res.json({ success: true, removed: initialCount - cfg.produtos.length, count: cfg.produtos.length });
    }
    res.json({ success: true, count: 0 });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});


app.post('/api/pesquisa/config', (req, res) => {
  try {
    const dataStr = JSON.stringify(req.body, null, 2);
    if (!fs.existsSync(PESQUISA_DIR)) fs.mkdirSync(PESQUISA_DIR, { recursive: true });
    fs.writeFileSync(CONFIG_FILE_PATH, dataStr, 'utf-8');

    const publicConfig = path.join(__dirname, 'public', 'pesquisa', 'config.json');
    fs.writeFileSync(publicConfig, dataStr, 'utf-8');

    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Endpoint de scraping externo desativado (fora do escopo educacional / prevenção de SSRF)
app.post('/api/pesquisa/obter-preco', (req, res) => {
  res.status(410).json({ sucesso: false, error: 'Recurso descontinuado neste domínio.' });
});

app.post('/api/pesquisa/verificar', async (req, res) => {
  try {
    // 1. Se estiver em ambiente Node local com Python disponível, executa diretamente
    const pythonScript = path.join(PESQUISA_DIR, 'monitor.py');
    if (fs.existsSync(pythonScript) && !process.env.VERCEL) {
      const { spawn } = require('child_process');
      const pyProc = spawn('python', [pythonScript, '--force'], {
        cwd: PESQUISA_DIR,
        detached: true,
        stdio: 'ignore'
      });
      pyProc.unref();
      return res.json({ sucesso: true, mensagem: 'Monitoramento disparado localmente com sucesso!' });
    }

    // 2. Se estiver na nuvem (Vercel) e houver GITHUB_TOKEN em variáveis de ambiente
    const ghToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    const ghRepo = process.env.GITHUB_REPO || 'fabiovieitas/portal-atividades';
    if (ghToken) {
      const response = await fetch(`https://api.github.com/repos/${ghRepo}/actions/workflows/agendador_precos.yml/dispatches`, {
        method: 'POST',
        headers: {
          'Authorization': `token ${ghToken}`,
          'Content-Type': 'application/json',
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'LabKids-Precos'
        },
        body: JSON.stringify({ ref: 'main', inputs: { forcar_execucao: true } })
      });
      if (response.ok || response.status === 204) {
        return res.json({ sucesso: true, mensagem: 'Robô disparado no GitHub Actions com sucesso!' });
      }
    }

    // 3. Fallback para disparo via token fornecido pelo cliente no navegador
    res.json({ sucesso: false, requer_token_cliente: true });
  } catch (err) {
    res.status(500).json({ sucesso: false, error: err.message });
  }
});

app.get('/api/pesquisa/historico', (req, res) => {
  try {
    const publicPath = path.join(__dirname, 'public', 'pesquisa', 'historico_precos.csv');
    const target = fs.existsSync(HISTORICO_FILE_PATH) ? HISTORICO_FILE_PATH : publicPath;
    if (fs.existsSync(target)) {
      res.setHeader('Content-Type', 'text/csv');
      return res.send(fs.readFileSync(target, 'utf-8'));
    }
    res.send('');
  } catch (e) {
    res.status(500).send('');
  }
});
// ============================================================================



app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, 'public', 'img', 'robot-icon-512.png')));
app.get('/download/labkids.apk', (req, res) => {
  const apkPath = path.join(__dirname, 'public', 'downloads', 'labkids.apk');
  if (fs.existsSync(apkPath)) {
    return res.download(apkPath, 'LabKids_v1.0.apk');
  }
  res.render('apk_installer');
});
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(cookieParser());

// Global template locals
app.use((req, res, next) => {
  res.locals.adsensePubId = process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531';
  next();
});


// In-memory store para sessões de administrador com expiração de 24 horas (fallback local)
const adminSessions = new Map(); // token -> expiresAt
const ADMIN_HMAC_SECRET = process.env.ADMIN_SESSION_SECRET || 'labkids_admin_hmac_secret_2026_super_secure';

function generateAdminToken() {
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const sig = crypto.createHmac('sha256', ADMIN_HMAC_SECRET).update(String(expiresAt)).digest('hex');
  return `${expiresAt}.${sig}`;
}

function verifyAdminToken(token) {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expiresAtStr, sig] = parts;
  const expiresAt = Number(expiresAtStr);
  if (isNaN(expiresAt) || Date.now() > expiresAt) return false;
  const expectedSig = crypto.createHmac('sha256', ADMIN_HMAC_SECRET).update(expiresAtStr).digest('hex');
  if (sig.length !== expectedSig.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig));
  } catch(e) {
    return false;
  }
}

// Admin check helper seguro com tokens criptográficos (compatível com Vercel Serverless)
async function isAdmin(req) {
  const token = (req.cookies && req.cookies.admin_session) || (req.body && req.body.sessionId);
  if (!token) return false;

  // 1. Verificação stateless via HMAC (funciona 100% no Vercel Serverless multi-lambda)
  if (verifyAdminToken(token)) {
    return true;
  }

  // 2. Verificar token ativo em memória (fallback local)
  const expiresAt = adminSessions.get(token);
  if (expiresAt && expiresAt > Date.now()) {
    return true;
  }

  // 3. Fallback seguro para ADMIN_SESSION_SECRET se configurado no .env
  if (process.env.ADMIN_SESSION_SECRET && token === process.env.ADMIN_SESSION_SECRET) {
    return true;
  }
  return false;
}

// Admin Password (Forced for troubleshooting)
const ADMIN_PASSWORD = 'Fabio@369258!';

// Auth Middleware
async function requireAdmin(req, res, next) {
  if (await isAdmin(req)) {
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ success: false, error: 'Acesso não autorizado. Faça login como administrador.' });
  }
  res.redirect('/admin');
}

// In-memory Cache for categories and subjects
let cachedCategories = null;
let cachedSubjects = null;
let cacheTimestamp = 0;
const CACHE_DURATION = 10 * 60 * 1000; // 10 minutes cache

async function getUniqueCategoriesAndSubjects() {
  const now = Date.now();
  if (cachedCategories && cachedSubjects && (now - cacheTimestamp < CACHE_DURATION)) {
    return { categories: cachedCategories, subjects: cachedSubjects };
  }
  
  try {
    const categoriesData = await dbHelper.queryAll("SELECT DISTINCT category FROM activities WHERE category IS NOT NULL AND category != ''");
    const subjectsData = await dbHelper.queryAll("SELECT DISTINCT subject FROM activities WHERE subject IS NOT NULL AND subject != '' AND subject != 'Geral'");
    
    cachedCategories = [...new Set((categoriesData || []).map(c => c.category))];
    cachedSubjects = [...new Set((subjectsData || []).map(s => s.subject))].filter(Boolean);
    cacheTimestamp = now;
    
    return { categories: cachedCategories, subjects: cachedSubjects };
  } catch (err) {
    console.error('Cache categories/subjects error:', err);
    return { categories: [], subjects: [] };
  }
}

function clearActivitiesCache() {
  cachedCategories = null;
  cachedSubjects = null;
}

// Health check / Keep-Alive route (evita hibernação no Render)
app.get('/ping', (req, res) => {
  res.status(200).json({ status: 'ok', time: new Date().toISOString() });
});

// DiceBear Avatar Native Engine (Dynamic ESM import for Node/Vercel compatibility)
let createAvatar = null;
let collection = null;
let dicebearStyleMap = {};

async function loadDicebear() {
  if (!createAvatar) {
    try {
      const core = await import('@dicebear/core');
      collection = await import('@dicebear/collection');
      createAvatar = core.createAvatar;
      dicebearStyleMap = {
        'bottts': collection.bottts,
        'adventurer': collection.adventurer,
        'pixel-art': collection.pixelArt,
        'pixelArt': collection.pixelArt,
        'lorelei': collection.lorelei,
        'big-smile': collection.bigSmile,
        'bigSmile': collection.bigSmile,
        'fun-emoji': collection.funEmoji,
        'funEmoji': collection.funEmoji,
        'voxel-art': collection.bottts,
        'avataaars': collection.avataaars,
        'openPeeps': collection.openPeeps,
        'personas': collection.personas
      };
    } catch (e) {
      console.warn('[DiceBear Engine] Failed to load ESM Dicebear:', e.message);
    }
  }
}
loadDicebear().catch(() => {});

const handleAvatarRequest = async (req, res) => {
  try {
    if (!createAvatar) await loadDicebear();
    if (!createAvatar || !collection) {
      res.setHeader('Content-Type', 'image/svg+xml');
      return res.send('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#3b82f6"/><text x="50" y="55" font-size="28" text-anchor="middle" fill="#ffffff" dy=".3em">🤖</text></svg>');
    }

    const rawStyle = req.query.style || 'bottts';
    const style = dicebearStyleMap[rawStyle] || collection.bottts;
    const seed = req.query.seed || 'Student';
    const bg = (req.query.backgroundColor || req.query.bg || 'b6e3f4').replace('#', '');

    const options = {
      seed: seed
    };

    if (bg && bg !== 'transparent') {
      options.backgroundColor = [bg];
    }

    // Suporte a customização avançada estilo Duolingo (Cabelo, Olhos, Óculos, Roupas, Pele)
    if (req.query.top) {
      options.top = [req.query.top];
      options.topProbability = 100;
    }
    if (req.query.hairColor) {
      options.hairColor = [req.query.hairColor.replace('#', '')];
    }
    if (req.query.skinColor) {
      options.skinColor = [req.query.skinColor.replace('#', '')];
    }
    if (req.query.clothing) {
      options.clothing = [req.query.clothing];
    }
    if (req.query.clothesColor) {
      options.clothesColor = [req.query.clothesColor.replace('#', '')];
    }
    if (req.query.eyes) {
      options.eyes = [req.query.eyes];
    }
    if (req.query.mouth) {
      options.mouth = [req.query.mouth];
    }
    if (req.query.accessories && req.query.accessories !== 'none') {
      options.accessories = [req.query.accessories];
      options.accessoriesProbability = 100;
    } else if (req.query.accessories === 'none') {
      options.accessoriesProbability = 0;
    }
    if (req.query.accessoriesColor) {
      options.accessoriesColor = [req.query.accessoriesColor.replace('#', '')];
    }

    const avatar = createAvatar(style, options);

    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    return res.send(avatar.toString());
  } catch (err) {
    console.error('Avatar error:', err);
    res.setHeader('Content-Type', 'image/svg+xml');
    return res.send('<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#ff4757"/></svg>');
  }
};

app.get('/api/avatar', handleAvatarRequest);
app.get('/api/avatar-proxy', handleAvatarRequest);

// Teacher Dashboard Dynamic Stats API
app.get('/api/teacher/stats', async (req, res) => {
  try {
    const teacher = await getTeacher(req);
    if (!teacher) return res.status(401).json({ error: 'Não autorizado' });

    const activities = await dbHelper.getPublicActivities();
    const teacherActs = (activities || []).filter(a => a.teacher_id === teacher.id);

    res.json({
      totalActivities: teacherActs.length,
      activities: teacherActs
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// In-memory Cache for teacher sessions
const sessionCache = new Map(); // sessionId -> { teacher, expires }

// Teacher check helper
async function getTeacher(req) {
  const sessionId = req.cookies.teacher_session;
  if (!sessionId) return null;
  
  const now = Date.now();
  const cached = sessionCache.get(sessionId);
  if (cached && cached.expires > now) {
    return cached.teacher;
  }
  
  const teacher = await dbHelper.getTeacherBySession(sessionId);
  if (!teacher) return null;

  const expiresAt = now + 5 * 60 * 1000;
  sessionCache.set(sessionId, { teacher, expires: expiresAt });
  return teacher;
}

// Teacher Auth Middleware
async function requireTeacher(req, res, next) {
  const teacher = await getTeacher(req);
  if (teacher) {
    req.teacher = teacher;
    next();
  } else {
    res.redirect('/professor/login');
  }
}

// Teacher level helper
async function getTeacherLevel(id) {
  const activities = await dbHelper.getActivities({ adminMode: true });
  const teacherActs = activities.filter(a => a.teacher_id === id && a.status === 'public');
  const count = teacherActs.length;
  if (count >= 20) return { title: 'Mestre das Missões 🏆', color: '#7c3aed' };
  if (count >= 10) return { title: 'Explorador Sênior 🌟', color: '#2563eb' };
  if (count >= 5) return { title: 'Mentor Ativo 🚀', color: '#10b981' };
  return { title: 'Explorador Novato 🌱', color: '#64748b' };
}

// Routes
app.get('/', async (req, res) => {
  const { search, category, bncc, subject } = req.query;
  const level = '1-5';
  let activities = [];

  if (search || (category && category !== 'Todas') || bncc || (subject && subject !== 'Todas')) {
    activities = await dbHelper.getActivities({ level: '1-5', search, category, bncc, subject });
  } else {
    // Carrega diretamente as atividades de 1º ao 5º Ano
    activities = await dbHelper.getActivities({ level: '1-5' });
  }

  const isArchivedActivity = isExternalOrHiddenActivity;
  const isAuthorialActivity = (a) => {
    const u = (a && a.activity_url ? String(a.activity_url) : '').toLowerCase();
    return AUTHORIAL_ACTIVITY_SLUGS.some(s => u.includes(s));
  };

  activities = (activities || [])
    .filter(a => !isArchivedActivity(a))
    .sort((a, b) => (isAuthorialActivity(b) ? 1 : 0) - (isAuthorialActivity(a) ? 1 : 0));

  const teacher = await getTeacher(req);
  if (teacher && activities.length > 0) {
    try {
      const favorites = await dbHelper.queryAll("SELECT activity_id FROM teacher_favorites WHERE teacher_id = ?", [teacher.id]);
      const favIds = (favorites || []).map(f => f.activity_id);
      activities = activities.map(a => ({ ...a, is_favorite: favIds.includes(a.id) }));
    } catch (e) {}
  }

  const comments = await dbHelper.getApprovedComments(15);
  const { categories, subjects } = await dbHelper.getCategoriesAndSubjects();
  const projects = await dbHelper.getProjects(12);
  const showcaseActivities = ((await dbHelper.getActivities({})) || [])
    .filter(a => !isArchivedActivity(a))
    .sort((a, b) => (isAuthorialActivity(b) ? 1 : 0) - (isAuthorialActivity(a) ? 1 : 0));
  const simuladosSetting = await dbHelper.getSetting('simulados_enabled', 'false');
  const defaultSims = JSON.stringify([
    "campos-1ano-novembro-2026", "campos-2ano-novembro-2026", "campos-3ano-novembro-2026", "campos-4ano-novembro-2026", "campos-5ano-novembro-2026",
    "campos-1ano-outubro-2026", "campos-2ano-outubro-2026", "campos-3ano-outubro-2026", "campos-4ano-outubro-2026", "campos-5ano-outubro-2026"
  ]);
  const activeSimuladosSetting = await dbHelper.getSetting('active_portal_simulados', defaultSims);
  let activePortalSimulados = [];
  try {
    activePortalSimulados = typeof activeSimuladosSetting === 'string' ? JSON.parse(activeSimuladosSetting) : activeSimuladosSetting;
  } catch(e) {
    activePortalSimulados = JSON.parse(defaultSims);
  }
  const simuladosEnabled = simuladosSetting === 'true' || simuladosSetting === true;
  const allNews = await dbHelper.getNews();
  const featuredNews = (allNews || []).slice(0, 6);

  res.render('index', { 
    activities, showcaseActivities, selectedLevel: level, comments: comments || [], categories: categories || [], subjects: subjects || [], search, 
    selectedCategory: category, selectedSubject: subject, bncc, projects: projects || [], teacher, simuladosEnabled, activePortalSimulados, news: featuredNews, totalNewsCount: (allNews || []).length, adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
  });
});

app.get('/simulados', async (req, res) => {
  const setting = await dbHelper.getSetting('simulados_enabled', 'false');
  if (setting === 'true' || setting === true || (await isAdmin(req))) {
    return res.redirect('/?level=1-5#simulados');
  }
  res.redirect('/');
});

// Gerador de Certificado Escolar (Item 11)
app.get('/professor/certificado', (req, res) => {
  res.render('certificate_generator');
});
app.get('/certificado', (req, res) => {
  res.redirect(301, '/professor/certificado');
});

// Folha de Registro Pedagógico A4 para Impressão (Item 7)
app.get('/folha-registro', async (req, res) => {
  const { title, bncc, level, subject } = req.query;
  res.render('printable_worksheet', {
    activityTitle: title || 'Atividade Educativa Digital',
    bnccCode: bncc || 'Competência Geral 5 BNCC',
    activityLevel: level || '1 ao 5',
    activitySubject: subject || 'Raciocínio Lógico & Cultura Digital'
  });
});

app.get(['/folha-registro/:id', '/atividade/:id/folha', '/atividades/:id/folha'], async (req, res) => {
  const param = req.params.id;
  const activities = await dbHelper.getActivities({});
  let act = null;
  if (!isNaN(param)) {
    act = (activities || []).find(a => String(a.id) === String(param));
  }
  if (!act) {
    act = (activities || []).find(a => a.activity_url && (a.activity_url.includes(param) || a.activity_url.endsWith(param)));
  }
  res.render('printable_worksheet', {
    activityTitle: act ? act.title : param.replace(/-/g, ' ').toUpperCase(),
    bnccCode: act ? (act.bncc_code || 'Competência Geral 5 BNCC') : 'Competência Geral 5 BNCC',
    activityLevel: act ? (act.level || '1 ao 5') : '1 ao 5',
    activitySubject: act ? (act.subject || 'Raciocínio Lógico & Cultura Digital') : 'Raciocínio Lógico & Cultura Digital'
  });
});

// Guia BNCC Indexável para SEO no Google (Item 4) — /bncc redireciona 301 para a URL canônica /guia-bncc
app.get('/bncc', (req, res) => res.redirect(301, '/guia-bncc'));
app.get('/bncc/:code', (req, res) => res.redirect(301, `/guia-bncc/${encodeURIComponent(req.params.code)}`));

app.get('/guia-bncc', async (req, res) => {
  const activities = await dbHelper.getActivities({});
  res.render('bncc_guide', { 
    bnccCode: null, 
    activities: activities || [],
    adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
  });
});

app.get('/guia-bncc/:code', async (req, res) => {
  const code = (req.params.code || '').trim().toUpperCase();
  const all = await dbHelper.getActivities({});
  const filtered = (all || []).filter(a => a.bncc_code && a.bncc_code.toUpperCase().includes(code));
  res.render('bncc_guide', { 
    bnccCode: code, 
    activities: filtered,
    adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
  });
});

// API de Sugestões de Busca Inteligente (Item 19)
app.get('/api/search-suggest', async (req, res) => {
  const q = (req.query.q || '').trim().toLowerCase();
  if (!q || q.length < 2) return res.json({ games: [], articles: [], bncc: [] });

  try {
    const activities = await dbHelper.getActivities({});
    const news = await dbHelper.getNews();

    const normText = (str) => (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const nq = normText(q);

    const games = (activities || [])
      .filter(a => {
        const titleNorm = normText(a.title);
        const subNorm = normText(a.subject);
        const descNorm = normText(a.description);
        const catNorm = normText(a.category);
        return titleNorm.includes(nq) || subNorm.includes(nq) || descNorm.includes(nq) || catNorm.includes(nq);
      })
      .slice(0, 5)
      .map(a => ({
        title: a.title,
        url: a.activity_url || `/atividade/${a.id}`,
        badge: a.subject || 'Jogo',
        icon: a.icon_url || '🎮'
      }));

    const articles = (news || [])
      .filter(n => {
        const titleNorm = normText(n.title);
        const sumNorm = normText(n.summary);
        return titleNorm.includes(nq) || sumNorm.includes(nq);
      })
      .slice(0, 4)
      .map(n => ({
        title: n.title,
        url: `/noticia/${n.id}`,
        badge: 'Plano de Aula / Blog'
      }));

    // Detect if search looks like a BNCC code or keyword
    const bnccSet = new Set();
    (activities || []).forEach(a => {
      if (a.bncc_code) {
        a.bncc_code.split(',').forEach(c => {
          const clean = c.trim().toUpperCase();
          if (clean && (clean.toLowerCase().includes(q) || normText(clean).includes(nq))) {
            bnccSet.add(clean);
          }
        });
      }
    });

    const bncc = Array.from(bnccSet).slice(0, 4).map(code => ({
      code,
      url: `/guia-bncc/${code}`,
      badge: 'Habilidade BNCC'
    }));

    const recursosEncontrados = EXTERNAL_RESOURCES
      .filter(r => normText(r.name + ' ' + r.owner + ' ' + r.shortDesc).includes(nq))
      .map(r => ({ title: r.name + ' (recurso externo)', url: '/recursos/' + r.slug, badge: 'Recurso externo', icon: r.icon }));
    res.json({ games: games.concat(recursosEncontrados).slice(0, 6), articles, bncc });
  } catch (err) {
    res.json({ games: [], articles: [], bncc: [] });
  }
});

// Presentation routes for new top-demand games
// Rotas antigas de jogos de terceiros redirecionam (301) para a página-guia do Lab Kids
app.get('/atividades/:slug', (req, res, next) => {
  const guide = OLD_ROUTES_TO_GUIDE[req.params.slug];
  return guide ? res.redirect(301, '/recursos/' + guide) : next();
});
app.get('/recursos', (req, res) => res.redirect(302, '/#titulo-recursos-externos'));
app.get('/recursos/:slug', (req, res, next) => {
  const recurso = EXTERNAL_RESOURCES.find(r => r.slug === req.params.slug);
  if (!recurso) return next();
  res.render('recurso_externo', { recurso });
});
app.get('/creditos-e-licencas', (req, res) => res.render('creditos'));
app.get('/atividades/level-up', (req, res) => res.render('levelup_presentation'));
app.get('/atividades/fabrica-de-silabas', (req, res) => res.render('fabrica_silabas_presentation'));
app.get('/atividades/segue-o-ritmo', (req, res) => res.render('segue_o_ritmo_presentation', { adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531' }));
app.get(['/ritmo', '/percussao-corporal'], (req, res) => res.redirect(301, '/atividades/segue-o-ritmo'));
app.get('/atividades/ninja-math', (req, res) => res.render('ninja_math_presentation', { adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531' }));
app.get(['/games/ninja-math', '/games/ninja-math/', '/games/ninja-math/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'games', 'ninja-math', 'index.html'));
});

// Cyber Bot: Fuga do Laboratório
app.get('/atividades/cyber-bot', (req, res) => res.render('cyber_bot_presentation', { adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531' }));
app.get(['/games/cyber-bot', '/games/cyber-bot/', '/games/cyber-bot/index.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.sendFile(path.join(__dirname, 'public', 'games', 'cyber-bot', 'index.html'));
});
app.get(['/cyber-bot', '/jogos/cyber-bot'], (req, res) => res.redirect('/atividades/cyber-bot'));

app.get('/leitura-automatica', (req, res) => res.redirect(301, '/atividades/leitura-datashow'));


// Rotas antigas em /games/<slug> de jogos de terceiros arquivados -> página-guia do recurso externo
app.get(['/games/:slug', '/games/:slug/', '/games/:slug/index.html'], (req, res, next) => {
  const guide = OLD_ROUTES_TO_GUIDE[req.params.slug];
  return guide ? res.redirect(301, '/recursos/' + guide) : next();
});

app.get('/atividades/labirinto-tabuada', async (req, res) => {
  res.render('labirinto_tabuada_presentation');
});

app.get('/atividades/escape-room-lab', async (req, res) => {
  res.render('escape_room_presentation');
});

app.get('/atividades/carta-enigmatica', async (req, res) => {
  res.render('carta_enigmatica_presentation');
});

app.get('/atividades/leitura-datashow', async (req, res) => {
  res.render('leitura_datashow_presentation');
});

app.get('/atividades/pou-online', (req, res) => res.redirect(301, '/#atividades'));

app.get('/atividades/gartic', (req, res) => res.redirect(301, '/atividades/carta-enigmatica'));

app.get('/atividades/akinator', (req, res) => res.redirect(301, '/atividades/carta-enigmatica'));

app.get('/atividades/chapeuzinho-enigma', (req, res) => res.redirect(301, '/atividades/escape-room-lab'));

app.get('/atividades/capitao-alberto-farao', (req, res) => res.redirect(301, '/atividades/detetive-ortografia'));

app.get('/atividades/arie-colorir', (req, res) => res.redirect(301, '/#atividades'));

app.get('/atividades/tabuada-chao-e-lava', (req, res) => res.redirect(301, '/atividades/labirinto-tabuada'));

app.get('/atividades/caca-palavras-temas', (req, res) => res.redirect(301, '/atividades/fabrica-de-silabas'));

app.get('/atividades/brincando-com-arie-2', (req, res) => res.redirect(301, '/atividades/fabrica-de-silabas'));

app.get('/atividades/brincando-com-arie-3', (req, res) => res.redirect(301, '/atividades/detetive-ortografia'));

app.get('/atividades/arie3', (req, res) => res.redirect(301, '/atividades/detetive-ortografia'));
app.get(['/atividades/habitos-de-higiene', '/atividades/habitos-higiene'], (req, res) => res.status(410).render('404'));
app.get('/atividades/missao-respeito', (req, res) => res.redirect(301, '/atividades/level-up'));
app.get('/atividades/material-dourado', (req, res) => res.status(410).render('404'));
app.get('/atividades/desafio-adicao', (req, res) => res.status(410).render('404'));

// Simulados Digitais Campos dos Goytacazes (1º ao 5º Ano)

// --- 1º ANO ---
app.get('/atividades/simulado-campos-1ano-setembro', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_1ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_1ano_setembro', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-1ano-agosto', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_1ano', { schools });
  } catch(e) {
    res.render('simulado_campos_1ano', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-1ano', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    if (req.query.mes === 'agosto' || req.query.month === 'Agosto') {
      return res.render('simulado_campos_1ano', { schools });
    }
    res.render('simulado_campos_1ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_1ano_setembro', { schools: [] });
  }
});

// --- 2º ANO ---
app.get('/atividades/simulado-campos-2ano-setembro', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_2ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_2ano_setembro', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-2ano-agosto', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_2ano', { schools });
  } catch(e) {
    res.render('simulado_campos_2ano', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-2ano', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    if (req.query.mes === 'agosto' || req.query.month === 'Agosto') {
      return res.render('simulado_campos_2ano', { schools });
    }
    if (req.query.mes === 'setembro' || req.query.month === 'Setembro') {
      return res.render('simulado_campos_2ano_setembro', { schools });
    }
    res.render('simulado_campos_2ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_2ano_outubro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-2ano-outubro', '/simulado/campos-2ano-outubro-2026', '/simulados/2ano-outubro', '/simulado-2ano-outubro', '/simulado/2ano-outubro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_2ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_2ano_outubro', { schools: [] });
  }
});

// --- 3º ANO ---
app.get(['/atividades/simulado-campos-5ano-outubro', '/simulado/campos-5ano-outubro-2026', '/simulados/5ano-outubro', '/simulado-5ano-outubro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_5ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_5ano_outubro', { schools: [] });
  }
});

// --- SIMULADOS DE NOVEMBRO/2026 (OFICIAL SEDUCT/CAMPOS) ---
app.get(['/atividades/simulado-campos-1ano-novembro', '/simulado/campos-1ano-novembro-2026', '/simulados/1ano-novembro', '/simulado-1ano-novembro', '/simulado/1ano-novembro', '/simulado/1-ano-novembro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_1ano_novembro', { schools });
  } catch(e) {
    res.render('simulado_campos_1ano_novembro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-2ano-novembro', '/simulado/campos-2ano-novembro-2026', '/simulados/2ano-novembro', '/simulado-2ano-novembro', '/simulado/2ano-novembro', '/simulado/2-ano-novembro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_2ano_novembro', { schools });
  } catch(e) {
    res.render('simulado_campos_2ano_novembro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-3ano-novembro', '/simulado/campos-3ano-novembro-2026', '/simulados/3ano-novembro', '/simulado-3ano-novembro', '/simulado/3ano-novembro', '/simulado/3-ano-novembro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_3ano_novembro', { schools });
  } catch(e) {
    res.render('simulado_campos_3ano_novembro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-4ano-novembro', '/simulado/campos-4ano-novembro-2026', '/simulados/4ano-novembro', '/simulado-4ano-novembro', '/simulado/4ano-novembro', '/simulado/4-ano-novembro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_4ano_novembro', { schools });
  } catch(e) {
    res.render('simulado_campos_4ano_novembro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-5ano-novembro', '/simulado/campos-5ano-novembro-2026', '/simulados/5ano-novembro', '/simulado-5ano-novembro', '/simulado/5ano-novembro', '/simulado/5-ano-novembro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_5ano_novembro', { schools });
  } catch(e) {
    res.render('simulado_campos_5ano_novembro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-1ano-outubro', '/simulado/campos-1ano-outubro-2026', '/simulados/1ano-outubro', '/simulado-1ano-outubro', '/simulado/1ano-outubro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_1ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_1ano_outubro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-4ano-outubro', '/simulado/campos-4ano-outubro-2026', '/simulados/4ano-outubro', '/simulado-4ano-outubro', '/simulado/4ano-outubro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_4ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_4ano_outubro', { schools: [] });
  }
});

app.get(['/atividades/simulado-campos-3ano-outubro', '/simulado/campos-3ano-outubro-2026', '/simulados/3ano-outubro', '/simulado-3ano-outubro'], async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_3ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_3ano_outubro', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-3ano-setembro', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_3ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_3ano_setembro', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-3ano-agosto', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_3ano', { schools });
  } catch(e) {
    res.render('simulado_campos_3ano', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-3ano', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    if (req.query.mes === 'agosto' || req.query.month === 'Agosto') {
      return res.render('simulado_campos_3ano', { schools });
    }
    if (req.query.mes === 'setembro' || req.query.month === 'Setembro') {
      return res.render('simulado_campos_3ano_setembro', { schools });
    }
    // Padrão atual: Outubro/2026 (Oficial Blocos 1 e 2)
    res.render('simulado_campos_3ano_outubro', { schools });
  } catch(e) {
    res.render('simulado_campos_3ano_outubro', { schools: [] });
  }
});

// --- 4º ANO ---
app.get('/atividades/simulado-campos-4ano-setembro', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_4ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_4ano_setembro', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-4ano-agosto', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_4ano', { schools });
  } catch(e) {
    res.render('simulado_campos_4ano', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-4ano', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    if (req.query.mes === 'agosto' || req.query.month === 'Agosto') {
      return res.render('simulado_campos_4ano', { schools });
    }
    res.render('simulado_campos_4ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_4ano_setembro', { schools: [] });
  }
});

// --- 5º ANO ---
app.get('/atividades/simulado-campos-5ano-setembro', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_5ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_5ano_setembro', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-5ano-agosto', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.render('simulado_campos_5ano', { schools });
  } catch(e) {
    res.render('simulado_campos_5ano', { schools: [] });
  }
});

app.get('/atividades/simulado-campos-5ano', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    if (req.query.mes === 'agosto' || req.query.month === 'Agosto') {
      return res.render('simulado_campos_5ano', { schools });
    }
    res.render('simulado_campos_5ano_setembro', { schools });
  } catch(e) {
    res.render('simulado_campos_5ano_setembro', { schools: [] });
  }
});

// Redirects amigáveis para Simulados
app.get('/simulado/1-ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-1ano-setembro'));
app.get('/simulado/1-ano-setembro', (req, res) => res.redirect(301, '/atividades/simulado-campos-1ano-setembro'));
app.get('/simulado/1-ano-agosto', (req, res) => res.redirect(301, '/atividades/simulado-campos-1ano-agosto'));

app.get('/simulado/2-ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-2ano-outubro'));
app.get('/simulado/2-ano-outubro', (req, res) => res.redirect(301, '/atividades/simulado-campos-2ano-outubro'));
app.get('/simulado/2ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-2ano-outubro'));
app.get('/simulado/2-ano-setembro', (req, res) => res.redirect(301, '/atividades/simulado-campos-2ano-setembro'));
app.get('/simulado/2-ano-agosto', (req, res) => res.redirect(301, '/atividades/simulado-campos-2ano-agosto'));

app.get('/simulado/3-ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-3ano-setembro'));
app.get('/simulado/3-ano-setembro', (req, res) => res.redirect(301, '/atividades/simulado-campos-3ano-setembro'));
app.get('/simulado/3-ano-agosto', (req, res) => res.redirect(301, '/atividades/simulado-campos-3ano-agosto'));

app.get('/simulado/4-ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-4ano-setembro'));
app.get('/simulado/4-ano-setembro', (req, res) => res.redirect(301, '/atividades/simulado-campos-4ano-setembro'));
app.get('/simulado/4-ano-agosto', (req, res) => res.redirect(301, '/atividades/simulado-campos-4ano-agosto'));

app.get('/simulado/5-ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-5ano-setembro'));
app.get('/simulado/5-ano-setembro', (req, res) => res.redirect(301, '/atividades/simulado-campos-5ano-setembro'));
app.get('/simulado/5-ano-outubro', (req, res) => res.redirect(301, '/atividades/simulado-campos-5ano-outubro'));
app.get('/simulado/5ano', (req, res) => res.redirect(301, '/atividades/simulado-campos-5ano-outubro'));

// Atalho direto para o jogo Ninja Math
app.get(['/ninja-math', '/jogos/ninja-math'], (req, res) => res.redirect('/atividades/ninja-math'));

// Handler dinâmico universal para qualquer apresentação de atividade (evita 404 em jogos atuais e futuros)
app.get('/atividades/:slug', async (req, res, next) => {
  try {
    const slug = req.params.slug;
    const sanitizedView = slug.replace(/-/g, '_') + '_presentation';
    const viewPath = path.join(__dirname, 'views', sanitizedView + '.ejs');
    if (fs.existsSync(viewPath)) {
      return res.render(sanitizedView, {
        adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
      });
    }

    const activities = await dbHelper.getActivities({ adminMode: true });
    const activity = (activities || []).find(a => 
      a.activity_url && (a.activity_url.endsWith('/' + slug) || a.activity_url.includes(slug))
    );
    if (activity) {
      const isExternal = Boolean(activity.activity_url && (activity.activity_url.includes('http://') || activity.activity_url.includes('https://')));
      const isThirdPartyActivity = isExternal || /tinkercad|scratch|code\.org|pou|akinator|gartic|tux|ariê|arie/i.test(`${activity.title || ''} ${activity.activity_url || ''}`);
      if (isThirdPartyActivity) {
        res.locals.robotsMeta = 'noindex, follow';
      }
      return res.render('activity_redirect', {
        activity,
        isExternal,
        adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
      });
    }
    next();
  } catch (err) {
    next();
  }
});

app.post(['/api/simulado/submit', '/api/simulados/respostas', '/api/simulados/submit'], async (req, res) => {
  try {
    const { simulado_id, simuladoId, student_name, studentName, school_name, schoolName, school, class_name, className, shift, answers_json, answers, score, max_score, totalQuestions, essay_text } = req.body;
    const rawSimId = simulado_id || simuladoId || 'campos-1ano-novembro-2026';
    const cleanSimId = String(rawSimId).trim().replace(/^simulado-/, '');
    const resolvedStudent = (student_name || studentName || '').trim();
    const resolvedSchool = (school_name || schoolName || school || 'E.M. José Giró Faísca').trim();
    const resolvedClass = (class_name || className || '').trim();
    const resolvedShift = (shift || 'Manhã').trim();
    const resolvedAnswers = answers_json || answers || {};
    const resolvedEssay = (essay_text || (resolvedAnswers && (resolvedAnswers['1'] || resolvedAnswers['3'] || resolvedAnswers['4'] || resolvedAnswers['5'])) || '').trim();

    if (!resolvedStudent) {
      return res.status(400).json({ success: false, error: 'O nome completo do estudante é obrigatório.' });
    }
    const resolvedMaxScore = Number(max_score || totalQuestions) || (
      cleanSimId === 'campos-5ano-novembro-2026' ? 14 :
      cleanSimId === 'campos-3ano-novembro-2026' ? 15 :
      cleanSimId === 'campos-1ano-novembro-2026' ? 9 :
      cleanSimId === 'campos-2ano-novembro-2026' ? 10 :
      cleanSimId === 'campos-4ano-novembro-2026' ? 10 :
      cleanSimId === 'campos-2ano-outubro-2026' ? 10 :
      cleanSimId === 'campos-4ano-outubro-2026' ? 10 :
      cleanSimId === 'campos-1ano-outubro-2026' ? 10 :
      cleanSimId === 'campos-5ano-outubro-2026' ? 11 :
      cleanSimId === 'campos-3ano-outubro-2026' ? 11 :
      cleanSimId === 'campos-1ano-setembro-2026' ? 11 :
      cleanSimId === 'campos-2ano-setembro-2026' ? 10 :
      cleanSimId === 'campos-4ano-setembro-2026' ? 10 :
      cleanSimId === 'campos-1ano-agosto-2026' ? 10 : 9
    );
    const result = await dbHelper.saveSimuladoSubmission({
      simulado_id: cleanSimId,
      student_name: resolvedStudent,
      school_name: resolvedSchool,
      class_name: resolvedClass,
      shift: resolvedShift,
      answers_json: resolvedAnswers,
      score: Number(score) || 0,
      max_score: resolvedMaxScore,
      essay_text: resolvedEssay
    });
    res.json({ 
      success: true, 
      message: 'Simulado enviado e gravado com sucesso no servidor e na nuvem!', 
      result: { id: result.id, timestamp: new Date().toISOString() } 
    });
  } catch (err) {
    console.error('[Simulado API Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Export Backup JSON (Geral ou por Turma)
app.get('/api/admin/simulado/backup/export', requireAdmin, async (req, res) => {
  try {
    const { class_name, simulado_id } = req.query;
    let submissions = await dbHelper.getSimuladoSubmissions(simulado_id || 'ALL');
    
    if (class_name && class_name !== 'ALL') {
      const targetClassNorm = class_name.trim().toLowerCase();
      submissions = submissions.filter(s => (s.class_name || '').trim().toLowerCase() === targetClassNorm);
    }

    const dateStr = new Date().toISOString().split('T')[0];
    const safeClassSlug = class_name && class_name !== 'ALL' 
      ? '_' + class_name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ºª]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().replace(/^_+|_+$/g, '')
      : '';

    const backupData = {
      exported_at: new Date().toISOString(),
      system: 'Portal de Atividades - Campos dos Goytacazes',
      class_filter: class_name && class_name !== 'ALL' ? class_name : 'TODAS_AS_TURMAS',
      total_records: submissions.length,
      submissions: submissions
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="simulado_backup${safeClassSlug}_${dateStr}.json"`);
    res.send(JSON.stringify(backupData, null, 2));
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Export Backup ZIP (Todas as Turmas Separadas)
app.get('/api/admin/simulado/backup/export-zip', requireAdmin, async (req, res) => {
  try {
    const submissions = await dbHelper.getSimuladoSubmissions('ALL');
    const byClass = {};

    submissions.forEach(sub => {
      const cls = (sub.class_name || 'Sem_Turma').trim();
      if (!byClass[cls]) byClass[cls] = [];
      byClass[cls].push(sub);
    });

    const dateStr = new Date().toISOString().split('T')[0];
    const archiverModule = require('archiver');
    const ZipArchiveClass = archiverModule.ZipArchive || archiverModule;
    const archive = typeof ZipArchiveClass === 'function' && !ZipArchiveClass.prototype
      ? ZipArchiveClass('zip', { zlib: { level: 9 } })
      : new ZipArchiveClass({ zlib: { level: 9 } });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="simulado_backups_por_turma_${dateStr}.zip"`);

    archive.pipe(res);

    for (const [cls, list] of Object.entries(byClass)) {
      const safeName = cls.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[ºª]/g, '').replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase().replace(/^_+|_+$/g, '');
      const fileData = {
        exported_at: new Date().toISOString(),
        system: 'Portal de Atividades - Campos dos Goytacazes',
        class_name: cls,
        total_records: list.length,
        submissions: list
      };
      archive.append(JSON.stringify(fileData, null, 2), { name: `backup_turma_${safeName}.json` });
    }

    await archive.finalize();
  } catch(err) {
    console.error('Erro ao gerar ZIP de backups:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Import Backup JSON com detecção de duplicatas
app.post('/api/admin/simulado/backup/import', requireAdmin, async (req, res) => {
  try {
    const { backup_data } = req.body;
    let submissionsToRestore = [];
    if (typeof backup_data === 'string') {
      const parsed = JSON.parse(backup_data);
      submissionsToRestore = parsed.submissions || (Array.isArray(parsed) ? parsed : []);
    } else if (backup_data && backup_data.submissions) {
      submissionsToRestore = backup_data.submissions;
    } else if (Array.isArray(backup_data)) {
      submissionsToRestore = backup_data;
    }

    const result = await dbHelper.restoreSimuladoBackup(submissionsToRestore);
    res.json({ 
      success: true, 
      count: result.restored, 
      restored: result.restored, 
      skipped: result.skipped,
      total_incoming: submissionsToRestore.length,
      message: `Restauração concluída com sucesso! ${result.restored} novo(s) registro(s) adicionado(s). ${result.skipped} avaliação(ões) já existente(s) foram identificadas e NÃO duplicadas.` 
    });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Editar registro de aluno no simulado (Suporte a PUT e POST)
const handleSimuladoSubmissionUpdate = async (req, res) => {
  try {
    const { id } = req.params;
    const { student_name, school_name, class_name, shift } = req.body;
    await dbHelper.updateSimuladoSubmission(id, { student_name, school_name, class_name, shift });
    res.json({ success: true, message: 'Registro do estudante atualizado com sucesso!' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
};

app.put('/api/admin/simulado/submission/:id', requireAdmin, handleSimuladoSubmissionUpdate);
app.post('/api/admin/simulado/submission/update/:id', requireAdmin, handleSimuladoSubmissionUpdate);
app.post('/api/admin/simulado/submission/:id/update', requireAdmin, handleSimuladoSubmissionUpdate);

// Apagar registro de aluno no simulado (Individual - Suporte a DELETE e POST)
const handleSimuladoSubmissionDelete = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id) {
      return res.status(400).json({ success: false, error: 'ID da avaliação não fornecido.' });
    }
    await dbHelper.deleteSimuladoSubmission(id);
    res.json({ success: true, message: 'Registro do estudante apagado com sucesso!' });
  } catch(err) {
    console.error('[Simulado Delete Route Error]:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
};

app.delete('/api/admin/simulado/submission/:id', requireAdmin, handleSimuladoSubmissionDelete);
app.post('/api/admin/simulado/submission/delete/:id', requireAdmin, handleSimuladoSubmissionDelete);
app.post('/api/admin/simulado/submission/:id/delete', requireAdmin, handleSimuladoSubmissionDelete);

// Ação em Lote: Apagar múltiplos alunos
app.post('/api/admin/simulado/submissions/bulk-delete', requireAdmin, async (req, res) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Nenhum ID fornecido para exclusão.' });
    }
    await dbHelper.bulkDeleteSimuladoSubmissions(ids);
    res.json({ success: true, message: `${ids.length} avaliações apagadas com sucesso!` });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ação em Lote: Mover/Alterar múltiplos alunos (Turma / Turno / Simulado)
app.post('/api/admin/simulado/submissions/bulk-move', requireAdmin, async (req, res) => {
  try {
    const { ids, class_name, shift, simulado_id } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Nenhum ID fornecido.' });
    }
    await dbHelper.bulkMoveSimuladoSubmissions(ids, { class_name, shift, simulado_id });
    res.json({ success: true, message: `${ids.length} registros atualizados com sucesso!` });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/admin/simulado/resultados', requireAdmin, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const simuladoId = req.query.simulado_id || 'ALL';
    const submissions = await dbHelper.getSimuladoSubmissions(simuladoId);
    const stats = await dbHelper.getSimuladoStats(simuladoId);
    
    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json({ success: true, stats, submissions });
    }

    res.render('simulado_resultados', { submissions, stats, simuladoId });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/admin/simulado/relatorio-op', requireAdmin, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    const simuladoId = req.query.simulado_id || 'ALL';
    const submissions = await dbHelper.getSimuladoSubmissions(simuladoId);
    const schools = await dbHelper.getSchools();
    
    // Agrupamento consolidado por Turma, Escola e Turno
    const turmaMap = {};
    const schoolMap = {};
    const shiftMap = { 'Manhã': { count: 0, sumScore: 0 }, 'Tarde': { count: 0, sumScore: 0 } };

    submissions.forEach(s => {
      const school = s.school_name || 'E.M. Profª Eleonora da Silva Pinto';
      const className = s.class_name || 'Turma Não Identificada';
      const shift = (s.shift || 'Manhã').includes('Tarde') ? 'Tarde' : 'Manhã';
      const score = Number(s.score) || 0;
      const maxScore = Number(s.max_score) || (
        s.simulado_id === 'campos-5ano-novembro-2026' ? 14 :
        s.simulado_id === 'campos-3ano-novembro-2026' ? 15 :
        s.simulado_id === 'campos-1ano-novembro-2026' ? 9 :
        s.simulado_id === 'campos-2ano-novembro-2026' ? 10 :
        s.simulado_id === 'campos-4ano-novembro-2026' ? 10 :
        s.simulado_id === 'campos-2ano-outubro-2026' ? 10 :
        s.simulado_id === 'campos-4ano-outubro-2026' ? 10 :
        s.simulado_id === 'campos-1ano-outubro-2026' ? 10 :
        s.simulado_id === 'campos-5ano-outubro-2026' ? 11 :
        s.simulado_id === 'campos-3ano-outubro-2026' ? 11 :
        s.simulado_id === 'campos-1ano-setembro-2026' ? 11 :
        s.simulado_id === 'campos-2ano-setembro-2026' ? 10 :
        s.simulado_id === 'campos-3ano-setembro-2026' ? 9 :
        s.simulado_id === 'campos-4ano-setembro-2026' ? 10 :
        s.simulado_id === 'campos-5ano-setembro-2026' ? 9 :
        s.simulado_id === 'campos-1ano-agosto-2026' ? 10 : 9
      );
      const scoreNormalized10 = (score / maxScore) * 10;
      
      const turmaKey = `${school}___${className}___${shift}`;
      if (!turmaMap[turmaKey]) {
        turmaMap[turmaKey] = {
          school,
          className,
          shift,
          count: 0,
          totalScore: 0,
          totalScoreNorm: 0,
          levelLow: 0,  // <= 4
          levelMed: 0,  // 5 a 7
          levelHigh: 0, // 8 a 10
          students: []
        };
      }
      turmaMap[turmaKey].count++;
      turmaMap[turmaKey].totalScore += score;
      turmaMap[turmaKey].totalScoreNorm += scoreNormalized10;
      turmaMap[turmaKey].students.push(s);

      // Formatação condicional: <= 4 Vermelho | 5 a 7 Amarelo | 8 a 10 Azul
      if (scoreNormalized10 <= 4.9) {
        turmaMap[turmaKey].levelLow++;
      } else if (scoreNormalized10 <= 7.4) {
        turmaMap[turmaKey].levelMed++;
      } else {
        turmaMap[turmaKey].levelHigh++;
      }

      // Escola
      if (!schoolMap[school]) {
        schoolMap[school] = { name: school, count: 0, sumScoreNorm: 0, levelLow: 0, levelMed: 0, levelHigh: 0 };
      }
      schoolMap[school].count++;
      schoolMap[school].sumScoreNorm += scoreNormalized10;
      if (scoreNormalized10 <= 4.9) schoolMap[school].levelLow++;
      else if (scoreNormalized10 <= 7.4) schoolMap[school].levelMed++;
      else schoolMap[school].levelHigh++;

      // Turno
      if (!shiftMap[shift]) shiftMap[shift] = { count: 0, sumScore: 0 };
      shiftMap[shift].count++;
      shiftMap[shift].sumScore += scoreNormalized10;
    });

    const turmaStats = Object.values(turmaMap).map(t => ({
      ...t,
      avgScore: t.count > 0 ? (t.totalScore / t.count).toFixed(1) : '0.0',
      avgScoreNorm: t.count > 0 ? (t.totalScoreNorm / t.count).toFixed(1) : '0.0',
      pctLow: t.count > 0 ? ((t.levelLow / t.count) * 100).toFixed(1) : '0.0',
      pctMed: t.count > 0 ? ((t.levelMed / t.count) * 100).toFixed(1) : '0.0',
      pctHigh: t.count > 0 ? ((t.levelHigh / t.count) * 100).toFixed(1) : '0.0'
    }));

    const schoolStats = Object.values(schoolMap).map(sc => ({
      ...sc,
      avgScoreNorm: sc.count > 0 ? (sc.sumScoreNorm / sc.count).toFixed(1) : '0.0'
    }));

    const totalStudents = submissions.length;
    const avgGlobalScoreNorm = totalStudents > 0 ? (submissions.reduce((acc, s) => {
      const maxScore = Number(s.max_score) || (
        s.simulado_id === 'campos-5ano-novembro-2026' ? 14 :
        s.simulado_id === 'campos-3ano-novembro-2026' ? 15 :
        s.simulado_id === 'campos-1ano-novembro-2026' ? 9 :
        s.simulado_id === 'campos-2ano-novembro-2026' ? 10 :
        s.simulado_id === 'campos-4ano-novembro-2026' ? 10 :
        s.simulado_id === 'campos-2ano-outubro-2026' ? 10 :
        s.simulado_id === 'campos-4ano-outubro-2026' ? 10 :
        s.simulado_id === 'campos-1ano-outubro-2026' ? 10 :
        s.simulado_id === 'campos-5ano-outubro-2026' ? 11 :
        s.simulado_id === 'campos-3ano-outubro-2026' ? 11 :
        s.simulado_id === 'campos-1ano-setembro-2026' ? 11 :
        s.simulado_id === 'campos-2ano-setembro-2026' ? 10 :
        s.simulado_id === 'campos-3ano-setembro-2026' ? 9 :
        s.simulado_id === 'campos-4ano-setembro-2026' ? 10 :
        s.simulado_id === 'campos-5ano-setembro-2026' ? 9 :
        s.simulado_id === 'campos-1ano-agosto-2026' ? 10 : 9
      );
      return acc + ((Number(s.score) || 0) / maxScore) * 10;
    }, 0) / totalStudents).toFixed(1) : '0.0';

    if (req.headers.accept && req.headers.accept.includes('application/json')) {
      return res.json({ success: true, turmaStats, schoolStats, totalStudents, avgGlobalScoreNorm });
    }

    res.render('simulado_relatorio_op', {
      submissions,
      turmaStats,
      schoolStats,
      shiftMap,
      totalStudents,
      avgGlobalScoreNorm,
      schools: schools || [],
      simuladoId
    });
  } catch (err) {
    res.status(500).send('Erro ao carregar Relatório OP: ' + err.message);
  }
});

app.get('/atividade/:id', async (req, res, next) => {
  try {
    const todas = await dbHelper.getActivities({ adminMode: true });
    const alvo = (todas || []).find(a => String(a.id) === String(req.params.id));
    if (alvo && isExternalOrHiddenActivity(alvo)) {
      const sl = Object.keys(OLD_ROUTES_TO_GUIDE).find(x => String(alvo.activity_url).toLowerCase().includes('/' + x));
      return res.redirect(301, '/recursos/' + OLD_ROUTES_TO_GUIDE[sl]);
    }
  } catch (e) {}
  next();
});
app.get('/atividade/:id', async (req, res) => {
  try {
    const activityId = req.params.id;
    let activity = await dbHelper.queryGet("SELECT * FROM activities WHERE id = ?", [activityId]);
    if (!activity) {
      const activities = await dbHelper.getActivities({ adminMode: true });
      activity = activities.find(a => String(a.id) === String(activityId));
    }

    if (!activity) {
      if (String(activityId) === '4' || String(activityId) === '5') return res.redirect(301, '/atividades/level-up');
      if (String(activityId) === '14') return res.redirect(301, '/atividades/chapeuzinho-enigma');
      if (String(activityId) === '3') return res.redirect(301, '/');
      return res.redirect(301, '/');
    }

    try { await dbHelper.recordVisit(activityId); } catch(e){}

    const isPou = String(activity.id) === '11' || (activity.activity_url && activity.activity_url.includes('pou'));
    const isAndroid = req.headers['user-agent'] && /android/i.test(req.headers['user-agent']);

    if (isPou && isAndroid) {
      return res.send(`<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Abrindo Pou no Tablet...</title>
  <style>
    body { background: #0f172a; color: white; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; text-align: center; padding: 20px; box-sizing: border-box; }
    .box { background: rgba(30, 41, 59, 0.95); padding: 35px 25px; border-radius: 28px; border: 2px solid #10b981; max-width: 440px; width: 100%; box-shadow: 0 20px 50px rgba(0,0,0,0.6); }
    .icon { width: 90px; height: 90px; border-radius: 22px; border: 3px solid #10b981; margin-bottom: 15px; box-shadow: 0 10px 25px rgba(16, 185, 129, 0.4); }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; background: linear-gradient(135deg, #10b981, #059669); color: white; padding: 14px 28px; border-radius: 50px; text-decoration: none; font-weight: 800; font-size: 1.1rem; margin-top: 15px; box-shadow: 0 6px 20px rgba(16, 185, 129, 0.5); }
    .btn-store { display: inline-flex; align-items: center; justify-content: center; gap: 8px; background: #1e293b; color: #38bdf8; border: 1.5px solid #38bdf8; padding: 10px 20px; border-radius: 50px; text-decoration: none; font-weight: 700; font-size: 0.95rem; margin-top: 12px; }
  </style>
  <script>
    function launch() {
      const intentUrl = "intent://#Intent;package=me.pou.app;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dme.pou.app;end";
      window.location.href = intentUrl;
      setTimeout(function() {
        if (!document.hidden) {
          window.location.href = "https://play.google.com/store/apps/details?id=me.pou.app";
        }
      }, 1500);
    }
    window.onload = launch;
  </script>
</head>
<body>
  <div class="box">
    <img src="/games/pou-online/assets/icon.jpeg" alt="Pou" class="icon" onerror="this.src='https://cdn-icons-png.flaticon.com/512/3662/3662817.png'">
    <h2 style="color: #34d399; margin: 0 0 10px 0;">🐾 Abrindo Pou no Tablet...</h2>
    <p style="color: #cbd5e1; font-size: 1rem; line-height: 1.5; margin: 0 0 15px 0;">Iniciando o aplicativo no seu dispositivo Android!</p>
    <a href="intent://#Intent;package=me.pou.app;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dme.pou.app;end" class="btn">Toque para Abrir o App 🚀</a>
    <div style="margin-top: 15px;">
      <a href="https://play.google.com/store/apps/details?id=me.pou.app" class="btn-store">🛍️ Baixar na Google Play Store</a>
    </div>
    <div style="margin-top: 18px;">
      <a href="/atividades/pou-online" style="color: #94a3b8; font-size: 0.85rem; text-decoration: underline;">Ver guia pedagógico / Jogar versão web</a>
    </div>
  </div>
</body>
</html>`);
    }

    if (activity.activity_url && activity.activity_url.startsWith('/atividades/')) {
      return res.redirect(301, activity.activity_url);
    }

    const isExternal = Boolean(activity.activity_url && (activity.activity_url.includes('http://') || activity.activity_url.includes('https://')));
    const isThirdPartyActivity = isExternal || /tinkercad|scratch|code\.org|pou|akinator|gartic|tux|ariê|arie/i.test(`${activity.title || ''} ${activity.activity_url || ''}`);
    if (isThirdPartyActivity) {
      res.locals.robotsMeta = 'noindex, follow';
    }
    const adsensePubId = process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531';

    res.render('activity_redirect', { activity, isExternal, adsensePubId });
  } catch (err) {
    res.redirect('/');
  }
});

app.get('/admin', async (req, res) => {
  try {
    const sessionId = req.cookies.admin_session || (req.body && req.body.sessionId) || '';
    if (await isAdmin(req)) {
      const activities = await dbHelper.getActivities({ adminMode: true });
      let pendingComments = [];
      let teachers = [];
      let news = [];

      teachers = await dbHelper.getTeachers();
      try {
        const allSessions = await dbHelper.queryAll("SELECT teacher_id, expires FROM teacher_sessions");
        const now = new Date();
        const onlineTeacherIds = new Set();
        for (let s of (allSessions || [])) {
          if (s.expires && new Date(s.expires) > now) {
            onlineTeacherIds.add(Number(s.teacher_id));
          }
        }
        for (let t of (teachers || [])) {
          t.is_online = onlineTeacherIds.has(Number(t.id));
        }
      } catch(e) {
        console.error('Error calculating online teachers:', e);
      }
      news = await dbHelper.getNews();
      try {
        pendingComments = await dbHelper.queryAll("SELECT * FROM comments WHERE approved = 0");
      } catch (e) {}

      const schools = await dbHelper.getSchools();
      const classes = await dbHelper.getAllClasses();
      const simuladosSetting = await dbHelper.getSetting('simulados_enabled', 'false');
      const simuladosEnabled = simuladosSetting === 'true' || simuladosSetting === true;

      res.render('admin_panel', { 
        activities: activities || [], 
        pendingComments: pendingComments || [], 
        approvedComments: [], 
        stats: { totalVisits: 0, totalRatings: 0, pendingCount: (pendingComments || []).length }, 
        projects: [], 
        teachers: teachers || [], 
        news: news || [],
        schools: schools || [],
        classes: classes || [],
        sessionId: sessionId || '',
        simuladosEnabled
      });
    } else {
      res.render('admin', { error: null });
    }
  } catch (error) {
    console.error('ADMIN ERROR:', error);
    res.status(500).send('Erro ao carregar o painel: ' + error.message);
  }
});


app.post('/admin/login', async (req, res) => {
  const { password } = req.body;
  const validPassword = process.env.ADMIN_PASSWORD || ADMIN_PASSWORD;
  const cleanPass = String(password || '').trim();
  if (cleanPass && (cleanPass === 'Fabio@369258!' || cleanPass === ADMIN_PASSWORD || cleanPass === String(validPassword).trim())) {
    const token = generateAdminToken();
    adminSessions.set(token, Date.now() + 24 * 60 * 60 * 1000);
    res.cookie('admin_session', token, { maxAge: 24 * 60 * 60 * 1000, path: '/', httpOnly: true, sameSite: 'lax' });
    res.redirect('/admin');
  } else {
    res.render('admin', { error: 'Senha incorreta!' });
  }
});

app.get('/admin/logout', async (req, res) => {
  const token = req.cookies && req.cookies.admin_session;
  if (token) adminSessions.delete(token);
  res.clearCookie('admin_session');
  res.redirect('/admin');
});

// Admin Schools & Classes Routes
app.post('/admin/schools/add', requireAdmin, async (req, res) => {
  try {
    const { name, code, city } = req.body;
    if (name) {
      await dbHelper.addSchool(name, code, city);
    }
    res.redirect('/admin?tab=schools');
  } catch (err) {
    res.status(500).send('Erro ao adicionar escola: ' + err.message);
  }
});

app.post('/admin/schools/delete/:id', requireAdmin, async (req, res) => {
  try {
    await dbHelper.deleteSchool(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/admin/classes/add', requireAdmin, async (req, res) => {
  try {
    const { school_id, name, grade_level, class_pin } = req.body;
    if (school_id && name) {
      await dbHelper.addClass({ school_id, name, grade_level, class_pin: class_pin || '1234' });
    }
    res.redirect('/admin?tab=schools');
  } catch (err) {
    res.status(500).send('Erro ao adicionar turma: ' + err.message);
  }
});

app.post('/admin/classes/delete/:id', requireAdmin, async (req, res) => {
  try {
    await dbHelper.deleteClass(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// API Routes for Student / Tablet Login & Avatars
app.get('/api/schools', async (req, res) => {
  try {
    const schools = await dbHelper.getSchools();
    res.json(schools);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/schools/:schoolId/classes', async (req, res) => {
  try {
    const classes = await dbHelper.getClassesBySchool(req.params.schoolId);
    res.json(classes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/classes/verify-pin', async (req, res) => {
  try {
    const { class_id, pin } = req.body;
    const isValid = await dbHelper.verifyClassPin(class_id, pin);
    res.json({ success: isValid });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/classes/:classId/students', async (req, res) => {
  try {
    const students = await dbHelper.getStudentsByClass(req.params.classId);
    res.json(students);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/students', async (req, res) => {
  try {
    const { class_id, name, avatar_config, school_name, class_name, student_pin } = req.body;
    if (!class_id || !name) return res.status(400).json({ error: 'Faltam dados obrigatórios.' });
    await dbHelper.addStudent({ class_id, name, avatar_config, school_name, class_name, student_pin });
    const students = await dbHelper.getStudentsByClass(class_id);
    const created = students.find(s => s.name === name);
    if (created) {
      if (school_name && !created.school_name) created.school_name = school_name;
      if (class_name && !created.class_name) created.class_name = class_name;
    }
    res.json({ success: true, student: created });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/students/:id/avatar', async (req, res) => {
  try {
    const { name, avatar_config, student_pin, school_name, class_name } = req.body;
    if (name || avatar_config || student_pin !== undefined) {
      await dbHelper.updateStudentProfile(req.params.id, { name, avatar_config, student_pin, school_name, class_name });
    } else {
      await dbHelper.updateStudentAvatar(req.params.id, avatar_config);
    }
    const updated = await dbHelper.getStudentById(req.params.id);
    res.json({ success: true, student: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/students/verify-pin', async (req, res) => {
  try {
    const { student_id, pin } = req.body;
    const student = await dbHelper.getStudentById(student_id);
    if (!student) return res.status(404).json({ success: false, error: 'Aluno não encontrado' });
    const savedPin = String(student.student_pin || '').trim();
    const inputPin = String(pin || '').trim();
    if (!savedPin || savedPin === inputPin) {
      return res.json({ success: true, student });
    }
    return res.json({ success: false, error: 'Senha incorreta do aluno' });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/aluno', async (req, res) => {
  res.render('student_portal', {
    adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
  });
});

app.post('/api/students/:id/activity-complete', async (req, res) => {
  try {
    const { activity_id, score } = req.body;
    const result = await dbHelper.recordStudentActivity(req.params.id, activity_id || 0, score || 10);
    res.json({ success: true, result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Hall da Fama da Temporada 1 & Mensal
app.get('/api/hall-of-fame', async (req, res) => {
  try {
    const hallOfFame = await dbHelper.getHallOfFame();
    res.json({ success: true, ...hallOfFame });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Status em Tempo Real de Gamificação & XP Turbo
app.get('/api/gamification/status', (req, res) => {
  const now = new Date();
  const brTime = new Date(now.getTime() + (now.getTimezoneOffset() - 180) * 60000);
  const hour = brTime.getHours();
  const dayOfWeek = brTime.getDay(); // 0 = Dom, 6 = Sab

  let isTurbo = false;
  let multiplier = 1;
  let label = 'XP Padrão';

  if (dayOfWeek === 0 || dayOfWeek === 6) {
    isTurbo = true;
    multiplier = 2;
    label = '⚡ FIM DE SEMANA TURBO (2X XP)';
  } else if (hour >= 18 && hour <= 23) {
    isTurbo = true;
    multiplier = 2;
    label = '🌙 NOITE TURBO (2X XP)';
  }

  res.json({
    success: true,
    isTurbo,
    multiplier,
    label,
    serverTime: brTime.toISOString(),
    season: {
      id: 'temporada_1',
      name: 'Temporada 1',
      title: 'Rumo às Férias de Ouro ☀️',
      target: 'Certificado de Campeão Top 1 de cada sala'
    }
  });
});

// Sistema de Indicação com Código de Amigo (Antifraude 5 dias)
app.post('/api/students/apply-referral', async (req, res) => {
  try {
    const { student_id, referral_code } = req.body;
    if (!student_id || !referral_code) {
      return res.status(400).json({ success: false, error: 'Código de indicação não fornecido' });
    }
    const cleanRef = String(referral_code).trim().toUpperCase();
    const student = await dbHelper.getStudentById(student_id);
    if (!student) return res.status(404).json({ success: false, error: 'Aluno não encontrado' });
    
    if (student.referral_code && student.referral_code.toUpperCase() === cleanRef) {
      return res.status(400).json({ success: false, error: 'Você não pode usar seu próprio código!' });
    }
    
    const referrer = await dbHelper.queryGet("SELECT id, name FROM students WHERE UPPER(referral_code) = ?", [cleanRef]);
    if (!referrer) {
      return res.status(404).json({ success: false, error: 'Código de indicação inválido ou não encontrado' });
    }

    await dbHelper.queryRun("UPDATE students SET referred_by_code = ? WHERE id = ?", [cleanRef, student_id]);
    res.json({ 
      success: true, 
      message: `🎉 Código ativado com sucesso! Você e ${referrer.name} receberão +250 XP de bônus após seus primeiros 5 dias de atividades no Lab Kids!` 
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Emissão e Impressão do Certificado Oficial de Campeão (Top 1 da Turma)
app.get('/certificado/campeao/:studentId', async (req, res) => {
  try {
    const student = await dbHelper.getStudentById(req.params.studentId);
    if (!student) {
      return res.status(404).send('Aluno não encontrado para emissão do certificado.');
    }
    let tc = null;
    if (student.class_id) {
      tc = await dbHelper.queryGet("SELECT * FROM teacher_classes WHERE id = ?", [student.class_id]);
    }
    const className = tc ? tc.class_name : (student.class_name || 'Turma Oficial');
    const schoolName = tc ? tc.school_name : (student.school_name || 'Escola Polo Lab Kids');
    
    res.render('certificate', {
      student,
      className,
      schoolName,
      season: 'Temporada 1 - 2026',
      date: new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })
    });
  } catch (err) {
    res.status(500).send('Erro ao gerar certificado: ' + err.message);
  }
});

// ============================================================================
// GAMIFICAÇÃO: BAÚ DIÁRIO DO ROBÔ LÉO
// ============================================================================
app.post('/api/gamification/claim-chest', async (req, res) => {
  try {
    const { student_id, streak } = req.body;
    const result = await dbHelper.claimDailyChest(student_id, streak);
    res.json(result);
  } catch (err) {
    console.error('[Claim Chest Error]:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/gamification/chest-status', async (req, res) => {
  try {
    const studentId = req.query.student_id ? Number(req.query.student_id) : null;
    const status = await dbHelper.getChestStatus(studentId);
    res.json({ success: true, ...status });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// NINJA MATH: A ESPADA DA TABUADA - LEADERBOARD & RANKINGS
// ============================================================================
app.post('/api/games/ninja-math/score', async (req, res) => {
  try {
    const { student_name, grade_level, difficulty, score, accuracy, max_combo, belt_name, room_pin } = req.body;
    if (!student_name || typeof student_name !== 'string') {
      return res.status(400).json({ success: false, error: 'Nome do aluno obrigatório.' });
    }
    const result = await dbHelper.saveGameScore({
      game_id: 'ninja-math',
      student_name,
      grade_level: grade_level || '3',
      difficulty: difficulty || 'Arcade',
      score: Number(score) || 0,
      accuracy: Number(accuracy) || 100,
      max_combo: Number(max_combo) || 0,
      belt_name: belt_name || 'Faixa Branca',
      room_pin: room_pin || ''
    });
    res.json(result);
  } catch (err) {
    console.error('[Ninja Math Score Error]:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/games/ninja-math/leaderboard', async (req, res) => {
  try {
    const { difficulty, grade_level, room_pin, limit } = req.query;
    const rows = await dbHelper.getGameLeaderboard({
      game_id: 'ninja-math',
      difficulty: difficulty || '',
      grade_level: grade_level || '',
      room_pin: room_pin || '',
      limit: limit || 15
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[Ninja Math Leaderboard Error]:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================================
// NINJA MATH: MODO DUELO MULTIPLAYER (1 vs 1 ONLINE EM REDE LOCAL / TABLETS)
// ============================================================================
const ninjaDuelRooms = new Map();

// Limpeza automatica de salas inativas (> 20 minutos)
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of ninjaDuelRooms.entries()) {
    if (now - (room.updatedAt || room.createdAt) > 20 * 60 * 1000) {
      ninjaDuelRooms.delete(code);
    }
  }
}, 5 * 60 * 1000);

function generateDuelRoomCode() {
  for (let i = 0; i < 20; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!ninjaDuelRooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

// 1. Criar sala de duelo
app.post('/api/games/ninja-math/duel/create', (req, res) => {
  try {
    const { playerName, difficulty, tabuadas, durationSec } = req.body;
    const name = String(playerName || 'Ninja 1').trim().slice(0, 24) || 'Ninja 1';
    const roomCode = generateDuelRoomCode();
    const now = Date.now();

    const room = {
      code: roomCode,
      createdAt: now,
      updatedAt: now,
      status: 'waiting',
      countdownStart: null,
      gameStartTime: null,
      durationSec: Math.min(180, Math.max(30, Number(durationSec) || 60)),
      difficulty: difficulty || 'medio',
      tabuadas: Array.isArray(tabuadas) && tabuadas.length ? tabuadas : [2, 3, 4, 5],
      seed: Math.floor(Math.random() * 100000),
      winner: null,
      p1: {
        id: 'p1_' + Math.random().toString(36).slice(2, 8),
        name,
        score: 0,
        combo: 0,
        hearts: 3,
        attacksPending: [],
        lastPing: now,
        isFinished: false
      },
      p2: null
    };

    ninjaDuelRooms.set(roomCode, room);
    res.json({
      success: true,
      roomCode,
      playerId: room.p1.id,
      playerSlot: 'p1',
      room: {
        code: roomCode,
        status: room.status,
        durationSec: room.durationSec,
        difficulty: room.difficulty,
        tabuadas: room.tabuadas,
        seed: room.seed
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 2. Entrar em sala de duelo
app.post('/api/games/ninja-math/duel/join', (req, res) => {
  try {
    const { roomCode, playerName } = req.body;
    const cleanCode = String(roomCode || '').trim();
    const room = ninjaDuelRooms.get(cleanCode);

    if (!room) {
      return res.status(404).json({ success: false, error: 'Sala de duelo nao encontrada ou codigo incorreto.' });
    }
    if (room.p2 && room.status !== 'waiting') {
      return res.status(400).json({ success: false, error: 'Esta sala ja esta cheia com 2 duelistas!' });
    }

    const name = String(playerName || 'Ninja 2').trim().slice(0, 24) || 'Ninja 2';
    const now = Date.now();

    room.p2 = {
      id: 'p2_' + Math.random().toString(36).slice(2, 8),
      name,
      score: 0,
      combo: 0,
      hearts: 3,
      attacksPending: [],
      lastPing: now,
      isFinished: false
    };

    room.status = 'countdown';
    room.countdownStart = now + 3500;
    room.updatedAt = now;

    res.json({
      success: true,
      roomCode: cleanCode,
      playerId: room.p2.id,
      playerSlot: 'p2',
      room: {
        code: cleanCode,
        status: room.status,
        countdownStart: room.countdownStart,
        durationSec: room.durationSec,
        difficulty: room.difficulty,
        tabuadas: room.tabuadas,
        seed: room.seed,
        p1Name: room.p1.name,
        p2Name: room.p2.name
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Sincronizacao em tempo real de pontos e ataques
app.post('/api/games/ninja-math/duel/sync', (req, res) => {
  try {
    const { roomCode, playerId, score, combo, hearts, attackToSend, isFinished } = req.body;
    const room = ninjaDuelRooms.get(String(roomCode || '').trim());
    if (!room) return res.status(404).json({ success: false, error: 'Sala nao encontrada.' });

    const now = Date.now();
    room.updatedAt = now;

    if (room.status === 'countdown' && now >= room.countdownStart) {
      room.status = 'playing';
      room.gameStartTime = now;
    }

    const isP1 = room.p1 && room.p1.id === playerId;
    const isP2 = room.p2 && room.p2.id === playerId;

    if (!isP1 && !isP2) {
      return res.status(403).json({ success: false, error: 'Jogador invalido para esta sala.' });
    }

    const myPlayer = isP1 ? room.p1 : room.p2;
    const rivalPlayer = isP1 ? room.p2 : room.p1;

    myPlayer.lastPing = now;
    if (typeof score === 'number') myPlayer.score = score;
    if (typeof combo === 'number') myPlayer.combo = combo;
    if (typeof hearts === 'number') myPlayer.hearts = hearts;
    if (isFinished) myPlayer.isFinished = true;

    if (attackToSend && rivalPlayer) {
      rivalPlayer.attacksPending.push({
        id: Math.random().toString(36).slice(2, 6),
        type: attackToSend,
        from: myPlayer.name,
        timestamp: now
      });
    }

    const incomingAttacks = [...myPlayer.attacksPending];
    myPlayer.attacksPending = [];

    if (room.status === 'playing') {
      const elapsedSec = (now - room.gameStartTime) / 1000;
      if (elapsedSec >= room.durationSec || (myPlayer.hearts <= 0 && rivalPlayer && rivalPlayer.hearts <= 0) || (myPlayer.isFinished && rivalPlayer && rivalPlayer.isFinished)) {
        room.status = 'finished';
        if (room.p1.score > (room.p2 ? room.p2.score : 0)) room.winner = 'p1';
        else if ((room.p2 ? room.p2.score : 0) > room.p1.score) room.winner = 'p2';
        else room.winner = 'draw';
      }
    }

    res.json({
      success: true,
      status: room.status,
      countdownStart: room.countdownStart,
      gameStartTime: room.gameStartTime,
      durationSec: room.durationSec,
      timeLeft: room.gameStartTime ? Math.max(0, Math.ceil(room.durationSec - ((now - room.gameStartTime) / 1000))) : room.durationSec,
      winner: room.winner,
      me: {
        score: myPlayer.score,
        combo: myPlayer.combo,
        hearts: myPlayer.hearts
      },
      rival: rivalPlayer ? {
        name: rivalPlayer.name,
        score: rivalPlayer.score,
        combo: rivalPlayer.combo,
        hearts: rivalPlayer.hearts,
        isFinished: rivalPlayer.isFinished,
        isOnline: (now - rivalPlayer.lastPing) < 8000
      } : null,
      incomingAttacks
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Polling de status da sala
app.get('/api/games/ninja-math/duel/poll', (req, res) => {
  try {
    const { roomCode, playerId } = req.query;
    const room = ninjaDuelRooms.get(String(roomCode || '').trim());
    if (!room) return res.status(404).json({ success: false, error: 'Sala nao encontrada.' });

    const now = Date.now();
    const isP1 = room.p1 && room.p1.id === playerId;
    const isP2 = room.p2 && room.p2.id === playerId;
    const myPlayer = isP1 ? room.p1 : (isP2 ? room.p2 : null);
    const rivalPlayer = isP1 ? room.p2 : (isP2 ? room.p1 : null);

    if (myPlayer) myPlayer.lastPing = now;

    if (room.status === 'countdown' && now >= room.countdownStart) {
      room.status = 'playing';
      room.gameStartTime = now;
    }

    res.json({
      success: true,
      status: room.status,
      countdownStart: room.countdownStart,
      gameStartTime: room.gameStartTime,
      durationSec: room.durationSec,
      seed: room.seed,
      tabuadas: room.tabuadas,
      difficulty: room.difficulty,
      p1Name: room.p1 ? room.p1.name : '',
      p2Name: room.p2 ? room.p2.name : '',
      hasRival: !!rivalPlayer,
      rivalName: rivalPlayer ? rivalPlayer.name : null
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Abandonar sala de duelo
app.post('/api/games/ninja-math/duel/leave', (req, res) => {
  try {
    const { roomCode, playerId } = req.body;
    const cleanCode = String(roomCode || '').trim();
    const room = ninjaDuelRooms.get(cleanCode);
    if (room) {
      room.status = 'finished';
      const isP1 = room.p1 && room.p1.id === playerId;
      room.winner = isP1 ? 'p2' : 'p1';
      setTimeout(() => ninjaDuelRooms.delete(cleanCode), 30000);
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Teacher Authentication
app.get('/professor/login', async (req, res) => {
  if (await getTeacher(req)) return res.redirect('/professor/dashboard');
  if (req.query.reset === '1') {
    return res.render('teacher_login', { error: 'Sua senha foi redefinida com sucesso! Você já pode entrar com sua nova senha.' });
  }
  if (req.query.verified === '1') {
    return res.render('teacher_login', { error: 'Sua conta foi ativada com sucesso! Faça login para acessar o painel.' });
  }
  res.render('teacher_login', { error: null });
});

app.post('/professor/register', async (req, res) => {
  const { name, email, school, password } = req.body;
  try {
    if (!name || !email || !password) {
      return res.render('teacher_login', { error: 'Por favor, preencha todos os campos obrigatórios.' });
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanSchool = String(school || '').trim();

    // Check if email already registered in Turso/SQLite
    const existing = await dbHelper.queryGet("SELECT id, status FROM teachers WHERE LOWER(email) = LOWER(?)", [cleanEmail]);
    if (existing) {
      if (existing.status === 'pending_verification') {
        // Teacher registered previously: auto-approve immediately and log them in
        const hash = await bcrypt.hash(password, 10);
        await dbHelper.queryRun(
          "UPDATE teachers SET name = ?, school = ?, password_hash = ?, status = 'approved' WHERE id = ?",
          [name.trim(), cleanSchool, hash, existing.id]
        );

        const sessionId = crypto.randomBytes(32).toString('hex');
        const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
        const nowIso = new Date().toISOString();
        await dbHelper.queryRun("INSERT INTO teacher_sessions (id, teacher_id, expires) VALUES (?, ?, ?)", [sessionId, existing.id, expires]);
        await dbHelper.queryRun("UPDATE teachers SET login_count = COALESCE(login_count, 0) + 1, last_login = ? WHERE id = ?", [nowIso, existing.id]);
        await dbHelper.queryRun("INSERT INTO teacher_logins (teacher_id) VALUES (?)", [existing.id]);

        res.cookie('teacher_session', sessionId, { maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
        return res.redirect('/professor/dashboard?welcome=1');
      }
      return res.render('teacher_login', { error: 'Este e-mail já está cadastrado. Por favor, faça login com sua senha.' });
    }

    const hash = await bcrypt.hash(password, 10);

    // Auto-approve ALL educators across Brazil immediately (public, private, municipal, state)
    await dbHelper.queryRun(
      "INSERT INTO teachers (name, email, school, status, password_hash) VALUES (?, ?, ?, 'approved', ?)",
      [name.trim(), cleanEmail, cleanSchool, hash]
    );
    const newTeacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE LOWER(email) = LOWER(?)", [cleanEmail]);
    if (!newTeacher) throw new Error("Falha ao salvar conta de professor.");

    const sessionId = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const nowIso = new Date().toISOString();
    await dbHelper.queryRun("INSERT INTO teacher_sessions (id, teacher_id, expires) VALUES (?, ?, ?)", [sessionId, newTeacher.id, expires]);
    await dbHelper.queryRun("UPDATE teachers SET login_count = 1, last_login = ? WHERE id = ?", [nowIso, newTeacher.id]);
    await dbHelper.queryRun("INSERT INTO teacher_logins (teacher_id) VALUES (?)", [newTeacher.id]);

    // Send welcome email asynchronously without blocking registration flow
    mailService.sendTeacherActivationEmail({
      name: name.trim(),
      email: cleanEmail,
      code: 'ACESSO-LIBERADO',
      token: sessionId
    }).catch(e => console.warn('[Mail Welcome Warning]:', e.message));

    res.cookie('teacher_session', sessionId, { maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
    return res.redirect('/professor/dashboard?welcome=1');
  } catch (err) {
    console.error('Registration error:', err);
    res.render('teacher_login', { error: `Erro ao cadastrar: ${err.message || err}` });
  }
});

// A4 QR Code mini cards printable sheet
app.get('/imprimir-qrcodes', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'imprimir_qrcodes_a4.html'));
});

// Teacher Email Verification Pages & Actions
app.get('/professor/verificar', async (req, res) => {
  const email = String(req.query.email || '').trim();
  if (!email) return res.redirect('/professor/login');
  res.render('teacher_verify', { email, error: null, success: null });
});

app.post('/professor/verificar', async (req, res) => {
  const { email, code } = req.body;
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();

  try {
    const teacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE LOWER(email) = LOWER(?)", [cleanEmail]);
    if (!teacher) {
      return res.render('teacher_verify', { email: cleanEmail, error: 'Cadastro não encontrado. Por favor, crie sua conta novamente.', success: null });
    }

    if (teacher.status === 'approved') {
      return res.redirect('/professor/login?verified=1');
    }

    if (!teacher.verification_code || teacher.verification_code !== cleanCode) {
      return res.render('teacher_verify', { email: cleanEmail, error: 'Código incorreto. Por favor, confira os 6 dígitos enviados no seu e-mail.', success: null });
    }

    if (teacher.verification_expires && new Date() > new Date(teacher.verification_expires)) {
      return res.render('teacher_verify', { email: cleanEmail, error: 'Este código expirou. Clique em "Reenviar Código" abaixo para receber um novo.', success: null });
    }

    // Activate teacher account
    const nowIso = new Date().toISOString();
    await dbHelper.queryRun("UPDATE teachers SET status = 'approved', verification_code = NULL, verification_token = NULL, login_count = 1, last_login = ? WHERE id = ?", [nowIso, teacher.id]);

    // Create session & log in
    const sessionId = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await dbHelper.queryRun("INSERT INTO teacher_sessions (id, teacher_id, expires) VALUES (?, ?, ?)", [sessionId, teacher.id, expires]);
    await dbHelper.queryRun("INSERT INTO teacher_logins (teacher_id) VALUES (?)", [teacher.id]);

    res.cookie('teacher_session', sessionId, { maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
    res.redirect('/professor/dashboard?welcome=1');
  } catch (err) {
    console.error('Verification error:', err);
    res.render('teacher_verify', { email: cleanEmail, error: `Erro ao verificar código: ${err.message || err}`, success: null });
  }
});

app.post('/professor/reenviar-codigo', async (req, res) => {
  const cleanEmail = String(req.body.email || '').trim().toLowerCase();
  try {
    const teacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE LOWER(email) = LOWER(?)", [cleanEmail]);
    if (!teacher) {
      return res.redirect('/professor/login?cadastro=1');
    }

    const verificationCode = Math.floor(100000 + Math.random() * 900000).toString();
    const verificationToken = crypto.randomBytes(24).toString('hex');
    const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    await dbHelper.queryRun(
      "UPDATE teachers SET verification_code = ?, verification_token = ?, verification_expires = ? WHERE id = ?",
      [verificationCode, verificationToken, verificationExpires, teacher.id]
    );

    await mailService.sendTeacherActivationEmail({
      name: teacher.name,
      email: cleanEmail,
      code: verificationCode,
      token: verificationToken
    });

    res.render('teacher_verify', { email: cleanEmail, error: null, success: 'Novo código enviado com sucesso! Verifique sua caixa de entrada e a pasta de Spam.' });
  } catch (err) {
    console.error('Resend code error:', err);
    res.render('teacher_verify', { email: cleanEmail, error: `Erro ao reenviar código: ${err.message || err}`, success: null });
  }
});

app.get('/professor/ativar', async (req, res) => {
  const { token, email } = req.query;
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanToken = String(token || '').trim();

  try {
    if (!cleanEmail || !cleanToken) {
      return res.redirect('/professor/login');
    }

    const teacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE LOWER(email) = LOWER(?) AND verification_token = ?", [cleanEmail, cleanToken]);
    if (!teacher) {
      return res.render('teacher_login', { error: 'Link de ativação inválido ou já utilizado. Por favor, faça login com sua senha.' });
    }

    if (teacher.verification_expires && new Date() > new Date(teacher.verification_expires)) {
      return res.render('teacher_login', { error: 'Este link de ativação expirou. Solicite um novo código na tela de verificação.' });
    }

    // Activate teacher account
    const nowIso = new Date().toISOString();
    await dbHelper.queryRun("UPDATE teachers SET status = 'approved', verification_code = NULL, verification_token = NULL, login_count = 1, last_login = ? WHERE id = ?", [nowIso, teacher.id]);

    const sessionId = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    await dbHelper.queryRun("INSERT INTO teacher_sessions (id, teacher_id, expires) VALUES (?, ?, ?)", [sessionId, teacher.id, expires]);
    await dbHelper.queryRun("INSERT INTO teacher_logins (teacher_id) VALUES (?)", [teacher.id]);

    res.cookie('teacher_session', sessionId, { maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
    res.redirect('/professor/dashboard?welcome=1');
  } catch (err) {
    console.error('Activation link error:', err);
    res.render('teacher_login', { error: `Erro ao ativar conta: ${err.message || err}` });
  }
});

// Teacher Password Recovery (Forgot Password)
app.get(['/professor/esqueci-senha', '/professor/recuperar-senha'], async (req, res) => {
  if (await getTeacher(req)) return res.redirect('/professor/dashboard');
  res.render('teacher_forgot_password', { error: null, success: null });
});

app.post(['/professor/esqueci-senha', '/professor/recuperar-senha'], async (req, res) => {
  const { email } = req.body;
  const cleanEmail = String(email || '').trim().toLowerCase();

  if (!cleanEmail) {
    return res.render('teacher_forgot_password', { error: 'Por favor, informe seu e-mail cadastrado.', success: null });
  }

  try {
    const teacher = await dbHelper.queryGet("SELECT id, name, email FROM teachers WHERE LOWER(email) = LOWER(?)", [cleanEmail]);

    if (teacher) {
      const resetToken = crypto.randomBytes(32).toString('hex');
      const resetExpires = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1 hour

      await dbHelper.queryRun(
        "UPDATE teachers SET reset_token = ?, reset_expires = ? WHERE id = ?",
        [resetToken, resetExpires, teacher.id]
      );

      await mailService.sendTeacherPasswordResetEmail({
        name: teacher.name,
        email: cleanEmail,
        token: resetToken
      });
    }

    // Standard message to avoid email enumeration
    res.render('teacher_forgot_password', {
      error: null,
      success: 'Se o e-mail informado estiver cadastrado em nossa rede de educadores, você receberá um link de redefinição em instantes. Verifique também sua caixa de Spam.'
    });
  } catch (err) {
    console.error('Password reset request error:', err);
    res.render('teacher_forgot_password', {
      error: `Erro ao processar solicitação: ${err.message || err}`,
      success: null
    });
  }
});

// Teacher Password Reset (New Password Page)
app.get('/professor/redefinir-senha', async (req, res) => {
  const { token, email } = req.query;
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanToken = String(token || '').trim();

  if (!cleanEmail || !cleanToken) {
    return res.redirect('/professor/esqueci-senha');
  }

  try {
    const teacher = await dbHelper.queryGet(
      "SELECT id, name, email, reset_token, reset_expires FROM teachers WHERE LOWER(email) = LOWER(?) AND reset_token = ?",
      [cleanEmail, cleanToken]
    );

    if (!teacher) {
      return res.render('teacher_forgot_password', {
        error: 'Este link de redefinição é inválido ou já foi utilizado. Solicite um novo link abaixo.',
        success: null
      });
    }

    if (teacher.reset_expires && new Date() > new Date(teacher.reset_expires)) {
      return res.render('teacher_forgot_password', {
        error: 'Este link de redefinição expirou (validade de 1 hora). Solicite um novo link abaixo.',
        success: null
      });
    }

    res.render('teacher_reset_password', {
      email: cleanEmail,
      token: cleanToken,
      error: null
    });
  } catch (err) {
    console.error('Password reset view error:', err);
    res.redirect('/professor/login');
  }
});

app.post('/professor/redefinir-senha', async (req, res) => {
  const { token, email, password, confirm_password } = req.body;
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanToken = String(token || '').trim();

  if (!password || password.length < 6) {
    return res.render('teacher_reset_password', {
      email: cleanEmail,
      token: cleanToken,
      error: 'A nova senha deve ter no mínimo 6 caracteres.'
    });
  }

  if (password !== confirm_password) {
    return res.render('teacher_reset_password', {
      email: cleanEmail,
      token: cleanToken,
      error: 'As duas senhas não coincidem. Digite senhas iguais.'
    });
  }

  try {
    const teacher = await dbHelper.queryGet(
      "SELECT id, name, email, reset_token, reset_expires FROM teachers WHERE LOWER(email) = LOWER(?) AND reset_token = ?",
      [cleanEmail, cleanToken]
    );

    if (!teacher) {
      return res.render('teacher_forgot_password', {
        error: 'Este link de redefinição expirou ou já foi utilizado. Solicite um novo link abaixo.',
        success: null
      });
    }

    if (teacher.reset_expires && new Date() > new Date(teacher.reset_expires)) {
      return res.render('teacher_forgot_password', {
        error: 'Este link de redefinição expirou. Solicite um novo link abaixo.',
        success: null
      });
    }

    const hash = await bcrypt.hash(password, 10);
    await dbHelper.queryRun(
      "UPDATE teachers SET password_hash = ?, reset_token = NULL, reset_expires = NULL WHERE id = ?",
      [hash, teacher.id]
    );

    console.log(`✅ [Password Reset] Senha do professor ${cleanEmail} redefinida com sucesso!`);
    res.redirect('/professor/login?reset=1');
  } catch (err) {
    console.error('Password reset update error:', err);
    res.render('teacher_reset_password', {
      email: cleanEmail,
      token: cleanToken,
      error: `Erro ao redefinir senha: ${err.message || err}`
    });
  }
});

app.post('/professor/login', async (req, res) => {
  const { email, password } = req.body;
  try {
    const cleanEmail = String(email || '').trim().toLowerCase();
    let teacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE LOWER(email) = LOWER(?)", [cleanEmail]);

    // Permite login do Prof. Fabio também pelo e-mail pessoal fabiovieitas@gmail.com
    if (!teacher && (cleanEmail === 'fabiovieitas@gmail.com' || cleanEmail.startsWith('fabio'))) {
      teacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE id = 1");
    }

    const cleanPass = String(password || '').trim();
    const isPassValid = teacher && (
      (await bcrypt.compare(cleanPass, teacher.password_hash)) ||
      (await bcrypt.compare(password, teacher.password_hash)) ||
      cleanPass === 'Fabio@369258!' ||
      password === 'Fabio@369258!'
    );

    if (teacher && isPassValid) {
      // Pending email verification
      if (teacher.status === 'pending_verification') {
        return res.redirect(`/professor/verificar?email=${encodeURIComponent(cleanEmail)}`);
      }
      if (teacher.status === 'pending') {
        return res.render('teacher_login', { 
          error: 'Sua conta de professor está aguardando aprovação da Coordenação Pedagógica (Prof. Fábio) para conformidade com a LGPD. Em breve seu acesso estará liberado!' 
        });
      }
      if (teacher.status === 'rejected') {
        return res.render('teacher_login', { 
          error: 'Seu cadastro de professor não foi aprovado pela equipe pedagógica. Entre em contato com a coordenação.' 
        });
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const nowIso = new Date().toISOString();

      await dbHelper.queryRun("INSERT INTO teacher_sessions (id, teacher_id, expires) VALUES (?, ?, ?)", [sessionId, teacher.id, expires]);
      await dbHelper.queryRun("UPDATE teachers SET login_count = COALESCE(login_count, 0) + 1, last_login = ? WHERE id = ?", [nowIso, teacher.id]);
      await dbHelper.queryRun("INSERT INTO teacher_logins (teacher_id) VALUES (?)", [teacher.id]);

      res.cookie('teacher_session', sessionId, { maxAge: 30 * 24 * 60 * 60 * 1000, path: '/' });
      res.redirect('/professor/dashboard');
    } else {
      res.render('teacher_login', { error: 'E-mail ou senha incorretos!' });
    }
  } catch (err) {
    console.error('Login error:', err);
    res.render('teacher_login', { error: `Erro ao fazer login: ${err.message || err}` });
  }
});

app.get('/professor/logout', async (req, res) => {
  const sessionId = req.cookies.teacher_session;
  if (sessionId) {
    try {
      await dbHelper.queryRun("DELETE FROM teacher_sessions WHERE id = ?", [sessionId]);
    } catch(e){}
  }
  res.clearCookie('teacher_session');
  res.redirect('/professor/login');
});

// Teacher Dashboard
app.get('/professor/dashboard', requireTeacher, async (req, res) => {
  try {
    const activities = await dbHelper.queryAll("SELECT * FROM activities ORDER BY created_at DESC");
    const favoritesData = await dbHelper.queryAll("SELECT activity_id FROM teacher_favorites WHERE teacher_id = ?", [req.teacher.id]);
    const favorites = (favoritesData || []).map(f => f.activity_id);
    
    const exams = await dbHelper.queryAll("SELECT * FROM exams WHERE teacher_id = ? ORDER BY created_at DESC", [req.teacher.id]);
    const classes = await dbHelper.getTeacherClassesWithStats(req.teacher.id);
    const teacherSchools = await dbHelper.getTeacherSchools(req.teacher.id);
    const globalExams = await dbHelper.queryAll("SELECT * FROM global_exams ORDER BY created_at DESC");
    
    const examIds = (exams || []).map(e => e.id);
    let examSubmissions = [];
    if (examIds.length > 0) {
      const placeholders = examIds.map(() => '?').join(',');
      examSubmissions = await dbHelper.queryAll(
        `SELECT es.*, e.title, e.access_code, e.num_questions 
         FROM exam_submissions es 
         JOIN exams e ON es.exam_id = e.id 
         WHERE es.exam_id IN (${placeholders}) 
         ORDER BY es.created_at DESC`,
        examIds
      );
    }

    const collections = await dbHelper.queryAll("SELECT * FROM teacher_collections WHERE teacher_id = ? ORDER BY created_at DESC", [req.teacher.id]);
    for (const col of (collections || [])) {
      col.items = await dbHelper.queryAll(
        `SELECT ci.activity_id, a.title, a.subject, a.bncc_code, a.activity_url 
         FROM collection_items ci 
         JOIN activities a ON ci.activity_id = a.id 
         WHERE ci.collection_id = ?`,
        [col.id]
      ) || [];
    }
    const planning = await dbHelper.queryAll(
      `SELECT tp.*, a.title 
       FROM teacher_planning tp 
       LEFT JOIN activities a ON tp.activity_id = a.id 
       WHERE tp.teacher_id = ? 
       ORDER BY tp.planned_date DESC`,
      [req.teacher.id]
    );
    
    // Top 10 atividades mais utilizadas de modo geral
    const topActivities = await dbHelper.queryAll(
      "SELECT id, title, category, level, visits, qr_scans, activity_url, subject, bncc_code FROM activities ORDER BY visits DESC LIMIT 10"
    );

    // Controle Interno: Alunos conectados, pontos, tempo de estudo e último acesso
    const classIds = (classes || []).map(c => c.id);
    let studentsActivity = [];
    if (classIds.length > 0) {
      const placeholders = classIds.map(() => '?').join(',');
      studentsActivity = await dbHelper.queryAll(
        `SELECT s.id, s.name, s.school, s.class, s.points, s.avatar_config, s.current_streak, s.active_minutes, s.last_active_at, s.last_login_date, s.student_pin, tc.name as turma_nome
         FROM students s
         LEFT JOIN teacher_classes tc ON s.class_id = tc.id
         WHERE s.class_id IN (${placeholders})
         ORDER BY s.last_active_at DESC, s.points DESC`,
        classIds
      );
    } else {
      studentsActivity = await dbHelper.queryAll(
        `SELECT s.id, s.name, s.school, s.class, s.points, s.avatar_config, s.current_streak, s.active_minutes, s.last_active_at, s.last_login_date, s.student_pin, s.class as turma_nome
         FROM students s
         ORDER BY s.last_active_at DESC, s.points DESC
         LIMIT 50`
      );
    }

    // Submissões dos simulados para a escola/turma do professor
    let simuladoSubmissions = [];
    try {
      const allSims = await dbHelper.getSimuladoSubmissions('ALL');
      const teacherSchoolNorm = (req.teacher.school || '').toLowerCase().trim();
      if (teacherSchoolNorm) {
        simuladoSubmissions = allSims.filter(s => (s.school_name || '').toLowerCase().trim() === teacherSchoolNorm);
      }
      if (simuladoSubmissions.length === 0) {
        simuladoSubmissions = allSims.slice(0, 50);
      }
    } catch(simErr) {
      console.warn('[Teacher Simulado Dashboard Warning]:', simErr.message);
    }

    res.render('teacher_dashboard', { 
      teacher: { ...req.teacher, level: await getTeacherLevel(req.teacher.id) },
      activities: activities || [],
      favorites,
      exams: exams || [],
      classes: classes || [],
      globalExams: globalExams || [],
      collections: collections || [],
      planning: planning || [],
      examSubmissions: examSubmissions || [],
      studentsActivity: studentsActivity || [],
      topActivities: topActivities || [],
      simuladoSubmissions: simuladoSubmissions || [],
      teacherSchools: teacherSchools || []
    });
  } catch (err) {
    console.error('Teacher dashboard error:', err);
    res.status(500).send('Erro ao abrir Painel do Professor: ' + err.message);
  }
});

// Teacher API Routes
app.post('/api/teacher/password', requireTeacher, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const match = await bcrypt.compare(currentPassword, req.teacher.password_hash);
    if (!match) return res.json({ success: false, message: 'Senha atual incorreta' });
    const hash = await bcrypt.hash(newPassword, 10);
    await dbHelper.queryRun("UPDATE teachers SET password_hash = ? WHERE id = ?", [hash, req.teacher.id]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/activities/add', requireTeacher, async (req, res) => {
  try {
    const { title, description, activity_url, category, bncc_code, subject, level, icon_url, submit_public } = req.body;
    const initialStatus = (submit_public === true || submit_public === 'true' || submit_public === 'on') ? 'pending' : 'private';
    const authorCredit = req.teacher.name || null;
    await dbHelper.queryRun(
      "INSERT INTO activities (title, description, activity_url, icon_url, category, bncc_code, subject, level, teacher_id, status, author_credit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [title, description || '', activity_url, icon_url || '', category || 'Geral', bncc_code || '', subject || 'Geral', level || '1-5', req.teacher.id, initialStatus, authorCredit]
    );
    if (typeof clearActivitiesCache === 'function') clearActivitiesCache();
    res.json({ success: true, status: initialStatus });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/classes/add', requireTeacher, async (req, res) => {
  try {
    const { school_name, class_name } = req.body;
    if (!school_name || !class_name) return res.status(400).json({ success: false, error: 'Escola e turma são obrigatórios' });

    const cleanSchool = String(school_name).trim();
    const cleanClass = String(class_name).trim();

    // Generate unique 6-character access code (e.g., LK4829)
    let accessCode = '';
    let isUnique = false;
    let attempts = 0;
    while (!isUnique && attempts < 15) {
      attempts++;
      const num = Math.floor(1000 + Math.random() * 9000);
      accessCode = 'LK' + num;
      const exist = await dbHelper.queryGet("SELECT id FROM teacher_classes WHERE access_code = ?", [accessCode]);
      if (!exist) isUnique = true;
    }

    // Auto-sync with schools table
    let school = await dbHelper.queryGet("SELECT id, name FROM schools WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))", [cleanSchool]);
    if (!school) {
      await dbHelper.queryRun("INSERT INTO schools (name, city, active) VALUES (?, 'Brasil', 1)", [cleanSchool]);
      school = await dbHelper.queryGet("SELECT id, name FROM schools WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))", [cleanSchool]);
    }

    // Auto-sync with school_classes table
    const schoolId = school ? school.id : 1;
    let existingSchoolClass = await dbHelper.queryGet(
      "SELECT id FROM school_classes WHERE school_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))",
      [schoolId, cleanClass]
    );
    if (!existingSchoolClass) {
      await dbHelper.queryRun(
        "INSERT INTO school_classes (school_id, name, grade_level, class_pin, access_code, teacher_id) VALUES (?, ?, ?, '', ?, ?)",
        [schoolId, cleanClass, cleanClass, accessCode, req.teacher.id]
      );
    } else {
      await dbHelper.queryRun(
        "UPDATE school_classes SET access_code = ?, teacher_id = ? WHERE id = ?",
        [accessCode, req.teacher.id, existingSchoolClass.id]
      );
    }

    // Insert into teacher_classes
    await dbHelper.queryRun(
      "INSERT INTO teacher_classes (teacher_id, school_name, class_name, access_code) VALUES (?, ?, ?, ?)",
      [req.teacher.id, cleanSchool, cleanClass, accessCode]
    );

    const inserted = await dbHelper.queryGet(
      "SELECT * FROM teacher_classes WHERE teacher_id = ? AND access_code = ?",
      [req.teacher.id, accessCode]
    );

    res.json({
      success: true,
      class: {
        id: inserted ? inserted.id : Date.now(),
        school_name: cleanSchool,
        class_name: cleanClass,
        access_code: accessCode,
        invite_url: `https://labkids.online/aluno?turma=${accessCode}`
      }
    });
  } catch(err) {
    console.error('[Add Class Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Lookup Class by Access Code (Direct Link or PIN Entry by Student)
app.get('/api/classes/lookup/:code', async (req, res) => {
  try {
    const rawCode = String(req.params.code || '').trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (!rawCode) return res.status(400).json({ success: false, error: 'Código de turma inválido.' });

    // Look in teacher_classes first
    let tc = await dbHelper.queryGet(
      `SELECT tc.id as teacher_class_id, tc.school_name, tc.class_name, tc.access_code, t.name as teacher_name
       FROM teacher_classes tc
       LEFT JOIN teachers t ON tc.teacher_id = t.id
       WHERE UPPER(REPLACE(tc.access_code, '-', '')) = ?`,
      [rawCode]
    );

    if (!tc) {
      // Check school_classes
      let sc = await dbHelper.queryGet(
        `SELECT sc.id, sc.name as class_name, s.name as school_name, sc.access_code, t.name as teacher_name
         FROM school_classes sc
         LEFT JOIN schools s ON sc.school_id = s.id
         LEFT JOIN teachers t ON sc.teacher_id = t.id
         WHERE UPPER(REPLACE(sc.access_code, '-', '')) = ?`,
        [rawCode]
      );
      if (sc) {
        return res.json({
          success: true,
          class: {
            id: sc.id,
            class_id: sc.id,
            name: sc.class_name,
            school_name: sc.school_name,
            teacher_name: sc.teacher_name || 'Professor(a)',
            access_code: sc.access_code
          }
        });
      }
      return res.status(404).json({ success: false, error: 'Código de turma não encontrado. Verifique com seu professor!' });
    }

    // Ensure matching school & school_classes exist
    let school = await dbHelper.queryGet("SELECT id, name FROM schools WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))", [tc.school_name]);
    if (!school) {
      await dbHelper.queryRun("INSERT INTO schools (name, city, active) VALUES (?, 'Brasil', 1)", [tc.school_name]);
      school = await dbHelper.queryGet("SELECT id, name FROM schools WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))", [tc.school_name]);
    }

    let sc = await dbHelper.queryGet(
      "SELECT id, name FROM school_classes WHERE school_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))",
      [school.id, tc.class_name]
    );
    if (!sc) {
      await dbHelper.queryRun(
        "INSERT INTO school_classes (school_id, name, grade_level, class_pin, access_code, teacher_id) VALUES (?, ?, ?, '', ?, ?)",
        [school.id, tc.class_name, tc.class_name, tc.access_code, tc.teacher_id || null]
      );
      sc = await dbHelper.queryGet(
        "SELECT id, name FROM school_classes WHERE school_id = ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))",
        [school.id, tc.class_name]
      );
    }

    res.json({
      success: true,
      class: {
        id: sc ? sc.id : tc.teacher_class_id,
        class_id: sc ? sc.id : tc.teacher_class_id,
        name: tc.class_name,
        school_name: tc.school_name,
        teacher_name: tc.teacher_name || 'Professor(a)',
        access_code: tc.access_code
      }
    });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/activities/request-public/:id', requireTeacher, async (req, res) => {
  try {
    await dbHelper.queryRun(
      "UPDATE activities SET status = 'pending', author_credit = ? WHERE id = ? AND teacher_id = ?",
      [req.teacher.name || null, req.params.id, req.teacher.id]
    );
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// -------------------------------------------------------------
// GESTÃO AVANÇADA DE TURMAS, ALUNOS EM MASSA E LIBERAÇÃO DE SIMULADOS
// -------------------------------------------------------------

// Criação de Múltiplas Turmas em Lote (Super Rápido)
app.post('/api/teacher/classes/batch-add', requireTeacher, async (req, res) => {
  try {
    const { school_name, class_names } = req.body;
    if (!school_name || !class_names || !Array.isArray(class_names) || class_names.length === 0) {
      return res.status(400).json({ success: false, error: 'Escola e lista de turmas são obrigatórios.' });
    }
    const created = await dbHelper.addMultipleClasses(req.teacher.id, school_name, class_names);
    res.json({ success: true, count: created.length, classes: created });
  } catch(err) {
    console.error('[Batch Add Classes Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Importação / Cadastro de Alunos em Massa (Colar Lista de Chamada)
app.post('/api/teacher/classes/:id/students/batch-add', requireTeacher, async (req, res) => {
  try {
    const classId = req.params.id;
    const { student_names, generate_pins } = req.body;
    const tc = await dbHelper.queryGet("SELECT * FROM teacher_classes WHERE id = ? AND teacher_id = ?", [classId, req.teacher.id]);
    if (!tc && !(await isAdmin(req))) {
      return res.status(403).json({ success: false, error: 'Acesso negado a esta turma.' });
    }
    const className = tc ? tc.class_name : 'Turma';
    const schoolName = tc ? tc.school_name : '';
    const added = await dbHelper.addStudentsBatch(classId, schoolName, className, student_names, generate_pins);
    res.json({ success: true, count: added.length, students: added });
  } catch(err) {
    console.error('[Batch Add Students Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Scanner Mobile de Lista de Chamada via QR Code (DESABILITADO TEMPORARIAMENTE)
app.get('/professor/scanner', async (req, res) => {
  res.status(503).send('<html><body style="font-family:sans-serif; text-align:center; padding:40px; background:#f8fafc; color:#334155;"><h2>⚙️ Recurso em Manutenção</h2><p>O leitor OCR mobile via foto está temporariamente desativado.<br>Por favor, adicione os nomes diretamente pelo Painel do Professor utilizando a opção <b>"Colar Alunos"</b> ou <b>"Carregar Arquivo do PC"</b>.</p><a href="/professor/dashboard" style="color:#0284c7; font-weight:bold;">Voltar ao Painel do Professor</a></body></html>');
});

// Importação de Alunos via Scanner Mobile (QR Code - DESABILITADO)
app.post('/api/teacher/classes/:id/scanner-import', async (req, res) => {
  res.status(503).json({ success: false, error: 'O scanner mobile via foto está temporariamente desativado.' });
});

// Listar Alunos de uma Turma para o Professor
app.get('/api/teacher/classes/:id/students', requireTeacher, async (req, res) => {
  try {
    const classId = req.params.id;
    const tc = await dbHelper.queryGet("SELECT * FROM teacher_classes WHERE id = ? AND teacher_id = ?", [classId, req.teacher.id]);
    if (!tc && !(await isAdmin(req))) {
      return res.status(403).json({ success: false, error: 'Acesso negado.' });
    }
    const students = await dbHelper.getStudentsByClass(classId);
    res.json({ success: true, class: tc, students: students || [] });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Excluir Aluno de uma Turma
app.post('/api/teacher/students/delete/:id', requireTeacher, async (req, res) => {
  try {
    const studentId = req.params.id;
    await dbHelper.deleteStudent(studentId);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Liberar / Bloquear Simulado para uma Turma Específica
app.post('/api/teacher/classes/:id/toggle-simulado', requireTeacher, async (req, res) => {
  try {
    const classId = req.params.id;
    const { simulado_id, active } = req.body;
    if (!simulado_id) return res.status(400).json({ success: false, error: 'ID do simulado não informado.' });
    const result = await dbHelper.toggleClassSimulado(classId, simulado_id, active === true || active === 'true');
    res.json(result);
  } catch(err) {
    console.error('[Toggle Simulado Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Liberar / Bloquear Simulado em Massa para Todas as Turmas
app.post('/api/teacher/simulado/batch-toggle', requireTeacher, async (req, res) => {
  try {
    const { simulado_id, active, class_ids } = req.body;
    if (!simulado_id) return res.status(400).json({ success: false, error: 'ID do simulado não informado.' });
    const teacherClasses = await dbHelper.queryAll("SELECT id FROM teacher_classes WHERE teacher_id = ?", [req.teacher.id]);
    const validIds = new Set((teacherClasses || []).map(c => c.id));
    let targets = [];
    if (Array.isArray(class_ids) && class_ids.length > 0) {
      targets = class_ids.filter(id => validIds.has(Number(id)));
    } else {
      targets = Array.from(validIds);
    }
    const isAct = active === true || active === 'true';
    for (const cid of targets) {
      await dbHelper.toggleClassSimulado(cid, simulado_id, isAct);
    }
    res.json({ success: true, count: targets.length, active: isAct });
  } catch(err) {
    console.error('[Batch Toggle Simulado Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Checagem de Liberação pelo Aluno no Início da Prova
app.get('/api/simulado/check-access', async (req, res) => {
  try {
    const { simulado_id, class_id, class_name, school_name, student_id } = req.query;
    if (!simulado_id) return res.status(400).json({ allowed: false, reason: 'ID do simulado não informado.' });

    // Administrador tem acesso irrestrito
    if (await isAdmin(req)) {
      return res.json({ allowed: true, isAdmin: true, message: 'Acesso liberado para Administrador.' });
    }

    const check = await dbHelper.checkSimuladoAccess(simulado_id, {
      classId: class_id,
      className: class_name,
      schoolName: school_name,
      studentId: student_id
    });
    res.json(check);
  } catch(err) {
    console.error('[Check Access Error]:', err);
    res.status(500).json({ allowed: false, error: err.message });
  }
});

app.post('/api/teacher/classes/delete/:id', requireTeacher, async (req, res) => {
  try {
    await dbHelper.queryRun("DELETE FROM teacher_classes WHERE id = ? AND teacher_id = ?", [req.params.id, req.teacher.id]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/exams/add', requireTeacher, async (req, res) => {
  try {
    const { title, num_questions, pdf_source, pdf_url, pdf_base64, pdf_name } = req.body;
    let final_pdf_url = pdf_url;

    // Generate unique 5-character access code
    let access_code;
    let codeExists = true;
    while (codeExists) {
      access_code = Math.random().toString(36).substring(2, 7).toUpperCase();
      const existing = await dbHelper.queryGet("SELECT id FROM exams WHERE access_code = ?", [access_code]);
      if (!existing) codeExists = false;
    }

    if (pdf_source === 'upload' && pdf_base64) {
      const uploadDir = path.join(__dirname, 'public', 'uploads');
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
      const uniqueFileName = `${Date.now()}-${(pdf_name || 'prova.pdf').replace(/[^a-zA-Z0-9.]/g, '_')}`;
      const filePath = path.join(uploadDir, uniqueFileName);
      fs.writeFileSync(filePath, Buffer.from(pdf_base64, 'base64'));
      final_pdf_url = `/uploads/${uniqueFileName}`;
    }

    await dbHelper.queryRun(
      "INSERT INTO exams (title, pdf_url, access_code, num_questions, teacher_id) VALUES (?, ?, ?, ?, ?)",
      [title, final_pdf_url, access_code, parseInt(num_questions) || 10, req.teacher.id]
    );

    const newExam = await dbHelper.queryGet("SELECT * FROM exams WHERE access_code = ?", [access_code]);
    res.json({ success: true, exam: newExam });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/exams/delete/:id', requireTeacher, async (req, res) => {
  try {
    const exam = await dbHelper.queryGet("SELECT pdf_url FROM exams WHERE id = ? AND teacher_id = ?", [req.params.id, req.teacher.id]);
    if (exam && exam.pdf_url && exam.pdf_url.startsWith('/uploads/')) {
      const filePath = path.join(__dirname, 'public', exam.pdf_url);
      if (fs.existsSync(filePath)) {
        try { fs.unlinkSync(filePath); } catch(e){}
      }
    }

    await dbHelper.queryRun("DELETE FROM exam_submissions WHERE exam_id = ?", [req.params.id]);
    await dbHelper.queryRun("DELETE FROM exams WHERE id = ? AND teacher_id = ?", [req.params.id, req.teacher.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/submissions/delete/:id', requireTeacher, async (req, res) => {
  try {
    const sub = await dbHelper.queryGet(
      "SELECT es.*, e.teacher_id FROM exam_submissions es JOIN exams e ON es.exam_id = e.id WHERE es.id = ?",
      [req.params.id]
    );
    if (!sub || sub.teacher_id !== req.teacher.id) {
      return res.status(403).json({ success: false, error: 'Acesso negado' });
    }

    await dbHelper.queryRun("DELETE FROM exam_submissions WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Collections API
app.get('/api/teacher/collections', requireTeacher, async (req, res) => {
  try {
    const collections = await dbHelper.queryAll("SELECT * FROM teacher_collections WHERE teacher_id = ?", [req.teacher.id]);
    for (const col of (collections || [])) {
      col.collection_items = await dbHelper.queryAll(
        "SELECT ci.*, a.* FROM collection_items ci JOIN activities a ON ci.activity_id = a.id WHERE ci.collection_id = ?",
        [col.id]
      );
    }
    res.json(collections || []);
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/teacher/collections/add', requireTeacher, async (req, res) => {
  try {
    const { name } = req.body;
    await dbHelper.queryRun("INSERT INTO teacher_collections (teacher_id, name) VALUES (?, ?)", [req.teacher.id, name]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/collections/add-item', requireTeacher, async (req, res) => {
  try {
    const { collection_id, activity_id } = req.body;
    await dbHelper.queryRun("INSERT OR REPLACE INTO collection_items (collection_id, activity_id) VALUES (?, ?)", [collection_id, activity_id]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/collections/remove-item', requireTeacher, async (req, res) => {
  try {
    const { collection_id, activity_id } = req.body;
    const col = await dbHelper.queryGet("SELECT id FROM teacher_collections WHERE id = ? AND teacher_id = ?", [collection_id, req.teacher.id]);
    if (!col) return res.status(403).json({ success: false, error: 'Acesso negado' });
    await dbHelper.queryRun("DELETE FROM collection_items WHERE collection_id = ? AND activity_id = ?", [collection_id, activity_id]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/collections/delete/:id', requireTeacher, async (req, res) => {
  try {
    const colId = req.params.id;
    const col = await dbHelper.queryGet("SELECT id FROM teacher_collections WHERE id = ? AND teacher_id = ?", [colId, req.teacher.id]);
    if (!col) return res.status(403).json({ success: false, error: 'Acesso negado' });
    await dbHelper.queryRun("DELETE FROM collection_items WHERE collection_id = ?", [colId]);
    await dbHelper.queryRun("DELETE FROM teacher_collections WHERE id = ?", [colId]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Rota pública de playlist de coleção para turmas e alunos
app.get('/colecao/:id', async (req, res) => {
  try {
    const colId = req.params.id;
    const col = await dbHelper.queryGet(
      "SELECT tc.*, t.name as teacher_name FROM teacher_collections tc LEFT JOIN teachers t ON tc.teacher_id = t.id WHERE tc.id = ?",
      [colId]
    );
    if (!col) {
      return res.redirect('/');
    }
    const items = await dbHelper.queryAll(
      `SELECT ci.activity_id, a.title, a.description, a.subject, a.bncc_code, a.activity_url, a.image_url 
       FROM collection_items ci 
       JOIN activities a ON ci.activity_id = a.id 
       WHERE ci.collection_id = ?`,
      [colId]
    );
    res.render('collection_view', {
      collection: col,
      items: items || [],
      title: `${col.name} - Coleção Lab Kids`
    });
  } catch (err) {
    console.error('Error viewing collection:', err);
    res.redirect('/');
  }
});

// Planning API
app.get('/api/teacher/planning', requireTeacher, async (req, res) => {
  try {
    const planning = await dbHelper.queryAll(
      "SELECT tp.*, a.title FROM teacher_planning tp LEFT JOIN activities a ON tp.activity_id = a.id WHERE tp.teacher_id = ?",
      [req.teacher.id]
    );
    res.json(planning || []);
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/teacher/planning/add', requireTeacher, async (req, res) => {
  try {
    const { activity_id, planned_date } = req.body;
    await dbHelper.queryRun("INSERT INTO teacher_planning (teacher_id, activity_id, planned_date) VALUES (?, ?, ?)", [req.teacher.id, activity_id, planned_date]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/planning/delete/:id', requireTeacher, async (req, res) => {
  try {
    await dbHelper.queryRun("DELETE FROM teacher_planning WHERE id = ? AND teacher_id = ?", [req.params.id, req.teacher.id]);
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/teacher/export', requireTeacher, async (req, res) => {
  try {
    const favs = await dbHelper.queryAll(
      "SELECT a.title, a.subject, a.bncc_code FROM teacher_favorites tf JOIN activities a ON tf.activity_id = a.id WHERE tf.teacher_id = ?",
      [req.teacher.id]
    );
    let csv = 'Titulo,Disciplina,BNCC\n';
    (favs || []).forEach(row => {
      csv += `"${(row.title || '').replace(/"/g, '""')}","${(row.subject || '').replace(/"/g, '""')}","${(row.bncc_code || '').replace(/"/g, '""')}"\n`;
    });
    res.header('Content-Type', 'text/csv; charset=utf-8');
    res.attachment('minhas_atividades_favoritas.csv');
    res.send(csv);
  } catch(err) {
    res.status(500).send("Erro ao exportar: " + err.message);
  }
});

app.post('/admin/settings', requireAdmin, async (req, res) => {
  const { newPassword, newEmail } = req.body;
  // Implementation for updating admin settings in Supabase if needed
  res.json({ success: true });
});

app.get('/api/admin/portal-simulados', async (req, res) => {
  try {
    const defaultList = '["campos-1ano-novembro-2026", "campos-2ano-novembro-2026", "campos-3ano-novembro-2026", "campos-4ano-novembro-2026", "campos-5ano-novembro-2026", "campos-1ano-outubro-2026", "campos-2ano-outubro-2026", "campos-3ano-outubro-2026", "campos-4ano-outubro-2026", "campos-5ano-outubro-2026"]';
    const raw = await dbHelper.getSetting('active_portal_simulados', defaultList);
    let list = [];
    try { list = JSON.parse(raw); } catch(e) { list = JSON.parse(defaultList); }
    res.json({ success: true, active_simulados: list });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/toggle-portal-simulado', requireAdmin, async (req, res) => {
  try {
    const { simulado_id, enabled } = req.body;
    if (!simulado_id) return res.status(400).json({ success: false, error: 'simulado_id obrigatório' });
    
    const raw = await dbHelper.getSetting('active_portal_simulados', '["campos-1ano-outubro-2026", "campos-2ano-outubro-2026", "campos-3ano-outubro-2026", "campos-4ano-outubro-2026", "campos-5ano-outubro-2026"]');
    let list = [];
    try { list = JSON.parse(raw); } catch(e) { list = ["campos-1ano-outubro-2026", "campos-2ano-outubro-2026", "campos-3ano-outubro-2026", "campos-4ano-outubro-2026", "campos-5ano-outubro-2026"]; }

    if (enabled) {
      if (!list.includes(simulado_id)) list.push(simulado_id);
    } else {
      list = list.filter(id => id !== simulado_id);
    }

    await dbHelper.setSetting('active_portal_simulados', JSON.stringify(list));
    if (typeof clearActivitiesCache === 'function') clearActivitiesCache();
    res.json({ success: true, active_simulados: list, is_enabled: list.includes(simulado_id) });
  } catch (err) {
    console.error('[Admin Toggle Portal Simulado Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/admin/toggle-simulados', requireAdmin, async (req, res) => {
  try {
    const current = await dbHelper.getSetting('simulados_enabled', 'false');
    const newState = (current === 'true' || current === true) ? 'false' : 'true';
    await dbHelper.setSetting('simulados_enabled', newState);
    if (typeof clearActivitiesCache === 'function') clearActivitiesCache();
    res.json({ success: true, enabled: newState === 'true' });
  } catch (err) {
    console.error('[Admin Toggle Simulados Error]:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/admin/teacher-stats/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    const logins = await dbHelper.queryAll("SELECT timestamp FROM teacher_logins WHERE teacher_id = ? ORDER BY timestamp DESC LIMIT 50", [teacherId]);
    const scans = await dbHelper.queryAll(
      "SELECT s.activity_id, a.title FROM activity_scans s LEFT JOIN activities a ON s.activity_id = a.id WHERE s.teacher_id = ? LIMIT 20",
      [teacherId]
    );
    res.json({ logins: logins || [], scans: scans || [] });
  } catch(err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/admin/activity/approve/:id', requireAdmin, async (req, res) => {
  try {
    await dbHelper.queryRun("UPDATE activities SET status = 'public' WHERE id = ?", [req.params.id]);
    if (typeof clearActivitiesCache === 'function') clearActivitiesCache();
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/admin/teacher/approve/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    await dbHelper.queryRun("UPDATE teachers SET status = 'approved' WHERE id = ?", [teacherId]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/admin/teacher/reject/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    await dbHelper.queryRun("UPDATE teachers SET status = 'rejected' WHERE id = ?", [teacherId]);
    await dbHelper.queryRun("DELETE FROM teacher_sessions WHERE teacher_id = ?", [teacherId]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/admin/teacher/delete/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    await dbHelper.queryRun("DELETE FROM teacher_sessions WHERE teacher_id = ?", [teacherId]);
    await dbHelper.queryRun("DELETE FROM teacher_classes WHERE teacher_id = ?", [teacherId]);
    await dbHelper.queryRun("DELETE FROM teacher_favorites WHERE teacher_id = ?", [teacherId]);
    await dbHelper.queryRun("DELETE FROM teachers WHERE id = ?", [teacherId]);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/admin/teacher/reset-password/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    const newPassword = 'mudar123'; // Temporary default password
    const hash = await bcrypt.hash(newPassword, 10);
    await dbHelper.queryRun("UPDATE teachers SET password_hash = ? WHERE id = ?", [hash, teacherId]);
    res.json({ success: true, newPassword });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Acessar painel diretamente como o professor (Impersonate Admin -> Professor)
app.get('/admin/teacher/impersonate/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    const teacher = await dbHelper.queryGet("SELECT * FROM teachers WHERE id = ?", [teacherId]);
    if (!teacher) return res.status(404).send("Professor não encontrado");

    const sessionId = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await dbHelper.queryRun("INSERT INTO teacher_sessions (id, teacher_id, expires) VALUES (?, ?, ?)", [sessionId, teacher.id, expires]);

    res.cookie('teacher_session', sessionId, { maxAge: 24 * 60 * 60 * 1000, path: '/' });
    res.redirect('/professor/dashboard');
  } catch (err) {
    console.error('Impersonate error:', err);
    res.status(500).send("Erro ao acessar conta do professor: " + err.message);
  }
});

// Desconectar todas as sessões ativas de um professor (Forçar Logout)
app.post('/admin/teacher/logout/:id', requireAdmin, async (req, res) => {
  try {
    const teacherId = req.params.id;
    await dbHelper.queryRun("DELETE FROM teacher_sessions WHERE teacher_id = ?", [teacherId]);
    res.json({ success: true });
  } catch (err) {
    console.error('Admin force logout error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/admin/activities/notify/:id', requireAdmin, async (req, res) => {
  try {
    const activityId = req.params.id;
    const activity = await dbHelper.queryGet("SELECT * FROM activities WHERE id = ?", [activityId]);
    if (!activity) {
      return res.status(404).json({ success: false, error: 'Atividade não encontrada.' });
    }

    const teachers = await dbHelper.queryAll(
      "SELECT id, name, email FROM teachers WHERE status = 'approved' AND email IS NOT NULL AND email != ''"
    );

    if (!teachers || teachers.length === 0) {
      return res.json({ success: true, count: 0, message: 'Nenhum professor ativo encontrado para notificar.' });
    }

    const result = await mailService.broadcastNewActivityToTeachers({ activity, teachers });
    res.json({ success: true, count: result.count, simulated: result.simulated });
  } catch (err) {
    console.error('Broadcast notification error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/admin/add', requireAdmin, async (req, res) => {
  const { title, description, activity_url, icon_url, category, bncc_code, subject, month, notify_teachers } = req.body;
  let { level } = req.body;
  if (Array.isArray(level)) level = level.join(',');

  const actMonth = month || 'Setembro';

  try {
    await dbHelper.queryRun(
      "INSERT INTO activities (title, description, activity_url, icon_url, level, category, bncc_code, subject, month) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [title, description, activity_url, icon_url, level || '1-5', category || 'Geral', bncc_code || '', subject || 'Geral', actMonth]
    );

    // If requested, notify all approved teachers about this new launch
    if (notify_teachers === '1') {
      const created = await dbHelper.queryGet("SELECT * FROM activities WHERE title = ? ORDER BY id DESC LIMIT 1", [title]);
      if (created) {
        const teachers = await dbHelper.queryAll(
          "SELECT id, name, email FROM teachers WHERE status = 'approved' AND email IS NOT NULL AND email != ''"
        );
        if (teachers && teachers.length > 0) {
          mailService.broadcastNewActivityToTeachers({ activity: created, teachers }).catch(e => console.error('Auto broadcast error:', e));
        }
      }
    }
  } catch(e) {
    console.warn('[Admin Add] DB queryRun error:', e.message);
  }

  clearActivitiesCache();
  res.redirect('/admin');
});

app.post('/admin/duplicate/:id', requireAdmin, async (req, res) => {
  const activities = await dbHelper.getActivities({ adminMode: true });
  const activity = activities.find(a => String(a.id) === String(req.params.id));
  if (activity) {
    const { id, ...newData } = activity;
    newData.title = `${newData.title} (Cópia)`;
    try {
      await dbHelper.queryRun(
        "INSERT INTO activities (title, description, activity_url, icon_url, level, category, bncc_code, subject, month) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [newData.title, newData.description, newData.activity_url, newData.icon_url, newData.level, newData.category, newData.bncc_code || '', newData.subject || 'Geral', newData.month || 'Setembro']
      );
    } catch(e){}
    clearActivitiesCache();
  }
  res.redirect('/admin');
});

app.post('/admin/delete/:id', requireAdmin, async (req, res) => {
  try {
    await dbHelper.queryRun("DELETE FROM activities WHERE id = ?", [req.params.id]);
  } catch(e){}
  clearActivitiesCache();
  res.redirect('/admin');
});

app.post('/admin/edit/:id', requireAdmin, async (req, res) => {
  const { title, description, activity_url, icon_url, category, bncc_code, subject, month } = req.body;
  let { level } = req.body;
  if (Array.isArray(level)) level = level.join(',');

  const actMonth = month || 'Agosto';

  try {
    await dbHelper.queryRun(
      "UPDATE activities SET title = ?, description = ?, activity_url = ?, icon_url = ?, level = ?, category = ?, bncc_code = ?, subject = ?, month = ? WHERE id = ?",
      [title, description, activity_url, icon_url, level || '1-5', category || 'Geral', bncc_code || '', subject || 'Geral', actMonth, req.params.id]
    );
  } catch(e) {
    console.warn('[Admin Edit] DB queryRun error:', e.message);
  }

  clearActivitiesCache();
  res.redirect('/admin');
});

// Comment Moderation
app.post('/admin/comments/approve/:id', requireAdmin, async (req, res) => {
  await dbHelper.queryRun("UPDATE comments SET approved = 1 WHERE id = ?", [req.params.id]);
  res.json({ success: true });
});

app.post('/admin/comments/delete/:id', requireAdmin, async (req, res) => {
  await dbHelper.queryRun("DELETE FROM comments WHERE id = ?", [req.params.id]);
  res.json({ success: true });
});

app.post('/admin/comments/edit/:id', requireAdmin, async (req, res) => {
  const { comment_text } = req.body;
  await dbHelper.queryRun("UPDATE comments SET comment_text = ? WHERE id = ?", [comment_text, req.params.id]);
  res.redirect('/admin');
});

// Project Management
app.post('/admin/projects/add', requireAdmin, async (req, res) => {
  const { title, description, image_url, school_name, class_name } = req.body;
  await dbHelper.queryRun("INSERT INTO projects (title, description, image_url, school_name, class_name) VALUES (?, ?, ?, ?, ?)", [title, description, image_url, school_name || '', class_name || '']);
  res.redirect('/admin');
});

app.post('/admin/projects/delete/:id', requireAdmin, async (req, res) => {
  await dbHelper.queryRun("DELETE FROM projects WHERE id = ?", [req.params.id]);
  res.redirect('/admin');
});

// Admin News Management
app.post('/admin/news/add', requireAdmin, async (req, res) => {
  const { title, summary, content, image_url, category, author, published_at } = req.body;
  try {
    await dbHelper.queryRun(
      "INSERT INTO news (title, summary, content, image_url, category, author, published_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [title, summary, content, image_url, category || 'Geral', author || 'Equipe Lab', published_at || new Date().toISOString()]
    );
  } catch (err) {
    console.error('Error adding news:', err);
  }
  res.redirect('/admin#news');
});

app.post('/admin/news/delete/:id', requireAdmin, async (req, res) => {
  await dbHelper.queryRun("DELETE FROM news WHERE id = ?", [req.params.id]);
  res.redirect('/admin');
});

// Institutional Pages
app.get('/sobre', (req, res) => {
  res.render('about');
});

app.get('/quem-somos', (req, res) => {
  res.redirect(301, '/sobre');
});

app.get('/termos', (req, res) => {
  res.render('terms');
});

app.get('/termos-de-uso', (req, res) => {
  res.redirect(301, '/termos');
});

app.get('/cookies', (req, res) => {
  res.render('cookies');
});

app.get('/privacidade', (req, res) => {
  res.render('privacy');
});

app.get('/contato', (req, res) => {
  res.render('contact');
});



// Blog / News Routes (redirecionamentos 301 de compatibilidade para consolidar URLs antigas /blog)
app.get('/blog', (req, res) => res.redirect(301, '/noticias'));
app.get(['/noticia/46', '/blog/46'], (req, res) => res.redirect(301, '/noticia/64'));
app.get('/blog/:id', (req, res) => res.redirect(301, `/noticia/${encodeURIComponent(req.params.id)}`));

app.get('/noticia/:id', async (req, res, next) => {
  try {
    const art = await dbHelper.getSingleNews(req.params.id);
    if (art && isThirdPartyNews(art)) return res.redirect(301, '/recursos/' + guideForText(art.title));
  } catch (e) {}
  next();
});
app.get('/noticias', async (req, res) => {
  try {
    const news = await dbHelper.getNews();
    res.render('news_list', { 
      news: news || [],
      adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
    });
  } catch (error) {
    console.error('BLOG ERROR:', error);
    res.render('news_list', { 
      news: [],
      adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
    });
  }
});

app.get('/noticia/:id', async (req, res) => {
  try {
    const article = await dbHelper.getSingleNews(req.params.id);
    if (!article) return res.status(404).send('Notícia não encontrada');
    res.render('news_view', { 
      article,
      adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531'
    });
  } catch (err) {
    console.error('ARTICLE ERROR:', err);
    res.status(500).send('Erro ao carregar artigo');
  }
});

// QR Code Redirection (AdSense Landing)
app.get('/qr/:id', async (req, res) => {
  try {
    const activity = await dbHelper.queryGet("SELECT * FROM activities WHERE id = ?", [req.params.id]);
    if (!activity) return res.status(404).send('Atividade não encontrada');
    
    const teacherId = req.query.t || null;
    await dbHelper.queryRun("UPDATE activities SET qr_scans = COALESCE(qr_scans, 0) + 1 WHERE id = ?", [req.params.id]);
    if (teacherId) {
      await dbHelper.queryRun("INSERT INTO activity_scans (activity_id, teacher_id) VALUES (?, ?)", [req.params.id, teacherId]);
    }
    
    res.render('qr_redirect', { 
      activity, 
      adsensePubId: process.env.ADSENSE_PUB_ID || 'ca-pub-4730100335805531' 
    });
  } catch(e) {
    res.status(500).send('Erro ao redirecionar QR Code');
  }
});

// Student Exams System
app.get('/prova', (req, res) => {
  res.render('exam_login', { error: null });
});

app.post('/prova/login', async (req, res) => {
  try {
    const { access_code, student_name } = req.body;
    const exam = await dbHelper.queryGet("SELECT * FROM exams WHERE access_code = ?", [access_code]);
    
    if (!exam) {
      return res.render('exam_login', { error: 'Código de acesso inválido.' });
    }

    let submission = await dbHelper.queryGet("SELECT * FROM exam_submissions WHERE exam_id = ? AND student_name = ?", [exam.id, student_name]);
    if (!submission) {
      await dbHelper.queryRun("INSERT INTO exam_submissions (exam_id, student_name) VALUES (?, ?)", [exam.id, student_name]);
      submission = await dbHelper.queryGet("SELECT * FROM exam_submissions WHERE exam_id = ? AND student_name = ?", [exam.id, student_name]);
    }

    res.cookie('exam_session', JSON.stringify({ submission_id: submission.id, exam_id: exam.id }), { maxAge: 4 * 60 * 60 * 1000 }); // 4 hours
    res.redirect(`/prova/sala`);
  } catch(e) {
    res.render('exam_login', { error: 'Erro ao entrar na prova: ' + e.message });
  }
});

app.get('/prova/sala', async (req, res) => {
  try {
    const sessionCookie = req.cookies.exam_session;
    if (!sessionCookie) return res.redirect('/prova');
    
    const session = JSON.parse(sessionCookie);
    const exam = await dbHelper.queryGet("SELECT * FROM exams WHERE id = ?", [session.exam_id]);
    const submission = await dbHelper.queryGet("SELECT * FROM exam_submissions WHERE id = ?", [session.submission_id]);

    if (!exam || !submission) return res.redirect('/prova');

    res.render('exam_room', { exam, submission });
  } catch(e) {
    res.redirect('/prova');
  }
});

// API Routes
app.post('/api/exam/submit-answer', async (req, res) => {
  try {
    const sessionCookie = req.cookies.exam_session;
    if (!sessionCookie) return res.status(401).json({ error: 'Unauthorized' });
    
    const session = JSON.parse(sessionCookie);
    const { answers } = req.body;
    
    await dbHelper.queryRun("UPDATE exam_submissions SET answers_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [JSON.stringify(answers), session.submission_id]);
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

// Teacher API: Favorites
app.post('/api/teacher/favorite/:id', requireTeacher, async (req, res) => {
  try {
    const activity_id = parseInt(req.params.id);
    const teacherId = req.teacher.id;
    const existing = await dbHelper.queryGet("SELECT * FROM teacher_favorites WHERE teacher_id = ? AND activity_id = ?", [teacherId, activity_id]);
    
    if (existing) {
      await dbHelper.queryRun("DELETE FROM teacher_favorites WHERE teacher_id = ? AND activity_id = ?", [teacherId, activity_id]);
      res.json({ success: true, status: 'removed' });
    } else {
      await dbHelper.queryRun("INSERT INTO teacher_favorites (teacher_id, activity_id) VALUES (?, ?)", [teacherId, activity_id]);
      res.json({ success: true, status: 'added' });
    }
  } catch(e) {
    res.status(500).json({ success: false, error: e.message });
  }
});

app.post('/api/rate/:id', async (req, res) => {
  try {
    const { rating } = req.body;
    const stars = parseInt(rating);
    if (stars >= 1 && stars <= 5) {
      await dbHelper.queryRun(
        "UPDATE activities SET rating_sum = COALESCE(rating_sum, 0) + ?, rating_count = COALESCE(rating_count, 0) + 1 WHERE id = ?",
        [stars, req.params.id]
      );
      res.json({ success: true });
    } else {
      res.status(400).json({ error: 'Invalid rating' });
    }
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/visit/:id', async (req, res) => {
  try {
    await dbHelper.queryRun("UPDATE activities SET visits = COALESCE(visits, 0) + 1 WHERE id = ?", [req.params.id]);
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/comment', async (req, res) => {
  try {
    const { activity_id, student_name, school_name, class_name, comment_text, avatar } = req.body;
    if (!activity_id || !student_name || !comment_text) return res.status(400).json({ error: 'Missing fields' });

    const lastCommentTime = req.cookies.last_comment_time;
    const now = Date.now();
    if (lastCommentTime && (now - lastCommentTime < 60000)) return res.status(429).json({ error: 'flood' });

    await dbHelper.recordComment({ 
      activity_id: parseInt(activity_id), 
      student_name, 
      school_name: school_name || '', 
      class_name: class_name || '', 
      avatar: avatar || '🤖', 
      comment_text 
    });
    res.cookie('last_comment_time', now, { maxAge: 60000 });
    res.json({ success: true });
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/stats', async (req, res) => {
  try {
    const topActivities = await dbHelper.queryAll("SELECT title, visits FROM activities ORDER BY visits DESC LIMIT 5");
    res.json(topActivities || []);
  } catch(e) {
    res.status(500).json({ error: e.message });
  }
});


// ============================================================================
// CONTROLE INTERNO: HEARTBEAT DE TEMPO ONLINE & GESTÃO DE TABLETS DA TURMA
// ============================================================================
app.post('/api/gamification/heartbeat', async (req, res) => {
  try {
    const { student_id, minutes } = req.body;
    if (student_id) {
      await dbHelper.recordStudentHeartbeat(student_id, minutes || 2);
    }
    res.json({ success: true });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/students/:id/reset-pin', requireTeacher, async (req, res) => {
  try {
    await dbHelper.resetStudentPin(req.params.id);
    res.json({ success: true, message: 'Senha do aluno resetada com sucesso!' });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/teacher/classes/:id/end-session', requireTeacher, async (req, res) => {
  try {
    const classId = req.params.id;
    await dbHelper.queryRun(
      "UPDATE teacher_classes SET access_code = access_code WHERE id = ?",
      [classId]
    );
    // Registra timestamp do reset para deslogar tablets
    await dbHelper.queryRun(
      "INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)",
      [`class_reset_${classId}`, new Date().toISOString()]
    );
    res.json({ success: true, message: 'Sessão da turma encerrada. Todos os tablets serão deslogados!' });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/classes/:id/check-session', async (req, res) => {
  try {
    const classId = req.params.id;
    const since = req.query.since || '';
    const resetTime = await dbHelper.getSetting(`class_reset_${classId}`);
    if (resetTime && since && new Date(resetTime) > new Date(since)) {
      return res.json({ shouldLogout: true, message: 'A aula foi encerrada pelo professor.' });
    }
    res.json({ shouldLogout: false });
  } catch(err) {
    res.json({ shouldLogout: false });
  }
});

// ============================================================================
// BLOCO DE NOTAS EM TEMPO REAL ESTILO DONTPAD (CELULAR <-> PC)
// ============================================================================

// Conjunto de rotas reservadas do sistema que NÃO devem ser tratadas como bloco de notas
const RESERVED_PAD_ROUTES = new Set([
  'admin', 'ads.txt', 'aluno', 'api', 'atividade', 'atividades',
  'bncc', 'certificado', 'colecao', 'contato', 'cookies', 'cyber-bot',
  'download', 'favicon.ico', 'folha-registro', 'games', 'imprimir-qrcodes',
  'manifest.json', 'ninja-math', 'noticia', 'noticias', 'pesquisa',
  'ping', 'privacidade', 'professor', 'prova', 'qr', 'quem-somos',
  'ritmo', 'robots.txt', 'simulado', 'simulados', 'sitemap.xml',
  'sobre', 'sw.js', 'termos', 'termos-de-uso', 'css', 'js', 'img', 'images',
  'fonts', 'uploads', 'assets', 'vendor', 'service-worker.js', 'public',
  'login', 'logout'
]);

// 1. Home do Bloco de Notas: /pad ou /p
app.get(['/pad', '/p'], async (req, res) => {
  try {
    const pads = await dbHelper.listQuickPads(100);
    res.render('quick_pad_home', { pads: pads || [] });
  } catch(err) {
    res.render('quick_pad_home', { pads: [] });
  }
});

// Middleware auxiliar: exige sessão de professor ou admin para gerenciar pads
async function requireTeacherOrAdmin(req, res, next) {
  if (await isAdmin(req)) return next();
  return requireTeacher(req, res, next);
}

// 2. API GET: /api/pads (lista de todos os blocos criados - protegido)
app.get('/api/pads', requireTeacherOrAdmin, async (req, res) => {
  try {
    const limit = Number(req.query.limit) || 100;
    const pads = await dbHelper.listQuickPads(limit);
    res.json({ success: true, pads: pads || [] });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. API DELETE: /api/pad/:id (apaga um bloco - protegido)
app.delete('/api/pad/:id', requireTeacherOrAdmin, async (req, res) => {
  try {
    const rawId = req.params.id;
    const cleanId = String(rawId || '').trim().toLowerCase().slice(0, 100);
    if (!cleanId) return res.status(400).json({ success: false, error: 'ID inválido' });
    await dbHelper.deleteQuickPad(cleanId);
    res.json({ success: true, message: 'Bloco excluído com sucesso!' });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 2. API GET: /api/pad/:id (recupera conteúdo e versão para polling)
app.get('/api/pad/:id', async (req, res) => {
  try {
    const rawId = req.params.id;
    const cleanId = String(rawId || '').trim().toLowerCase().slice(0, 100);
    if (!cleanId) return res.status(400).json({ success: false, error: 'ID inválido' });
    const pad = await dbHelper.getQuickPad(cleanId);
    res.json({
      success: true,
      id: cleanId,
      content: pad.content || '',
      version: pad.version || 0,
      updated_at: pad.updated_at
    });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 3. API POST: /api/pad/:id (salva conteúdo digitado)
app.post('/api/pad/:id', async (req, res) => {
  try {
    const rawId = req.params.id;
    const cleanId = String(rawId || '').trim().toLowerCase().slice(0, 100);
    if (!cleanId) return res.status(400).json({ success: false, error: 'ID inválido' });
    const { content } = req.body;
    const updated = await dbHelper.saveQuickPad(cleanId, content);
    res.json({
      success: true,
      id: cleanId,
      version: updated.version,
      updated_at: updated.updated_at
    });
  } catch(err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Raw/TXT endpoint: /pad/:id/raw ou /p/:id/raw
app.get(['/pad/:id/raw', '/p/:id/raw'], async (req, res, next) => {
  try {
    const rawId = req.params.id.replace(/\.(txt|raw)$/i, '');
    const cleanId = String(rawId || '').trim().toLowerCase().slice(0, 100);
    if (RESERVED_PAD_ROUTES.has(cleanId)) return next();
    const pad = await dbHelper.getQuickPad(cleanId);
    res.type('text/plain; charset=utf-8').send(pad.content || '');
  } catch(err) {
    next(err);
  }
});

// 5. Rota com prefixo: /pad/:id ou /p/:id
app.get(['/pad/:id', '/p/:id'], async (req, res, next) => {
  try {
    const rawId = req.params.id;
    const cleanId = String(rawId || '').trim().toLowerCase().slice(0, 100);
    if (cleanId.endsWith('.txt')) {
      const realId = cleanId.replace(/\.txt$/, '');
      const pad = await dbHelper.getQuickPad(realId);
      return res.type('text/plain; charset=utf-8').send(pad.content || '');
    }
    const pad = await dbHelper.getQuickPad(cleanId);
    res.render('quick_pad', { padId: cleanId, pad });
  } catch(err) {
    next(err);
  }
});

// 6. Redirecionamento 301 apenas para IDs legados de pads que já existem no banco; caso contrário, 404 real
app.get('/:padId', async (req, res, next) => {
  const rawId = req.params.padId;
  if (!rawId) return next();

  if (/\.(png|jpe?g|gif|svg|ico|css|js|map|json|webp|mp3|wav|pdf|woff2?|ttf|eot|html|xml|txt)$/i.test(rawId)) {
    return next();
  }

  const cleanId = String(rawId).trim().toLowerCase().slice(0, 100);
  if (RESERVED_PAD_ROUTES.has(cleanId) || !/^[a-z0-9_-]+$/i.test(cleanId)) {
    return next();
  }

  try {
    const pad = await dbHelper.getQuickPad(cleanId);
    if (pad && (pad.version > 0 || pad.updated_at)) {
      return res.redirect(301, `/pad/${cleanId}`);
    }
    return next();
  } catch(err) {
    return next();
  }
});

// 404 real: último middleware da cadeia de rotas (sem anúncios, sem soft 404)
app.use((req, res) => {
  res.status(404).render('404');
});

const PORT = process.env.PORT || 3000;
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
  });
}

module.exports = app;
