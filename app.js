// O Client ID da sua extensão AniSched

const CLIENT_ID = '1040345830968-4hvu86rveeqf54aujtk1q5frt2a4jga2.apps.googleusercontent.com';
const SCOPES = 'https://www.googleapis.com/auth/drive.appdata';

// Chave pública de API do Google Cloud (Opcional, mas altamente recomendada para carregar rankings sem login e sem depender de proxies)
// Dica: Restrinja essa chave no Google Cloud Console por HTTP Referrer para https://gblcastro.github.io/*
const GOOGLE_API_KEY = 'AIzaSyCmWYBSHqDSghFQVpcxhpdPgwJAO1eFGkI';

// URL de Web App do Google Apps Script (Alternativa caso use script de relay)
const GOOGLE_APPS_SCRIPT_URL = '';

// === Dados de fora (backup e ranking compartilhado) ===
// Qualquer pessoa pode criar um link de ranking: nada do arquivo entra na página sem passar por aqui
function escapeHtml(valor) {
  return String(valor ?? "").replace(/[&<>"'`]/g, c => `&#${c.charCodeAt(0)};`);
}

// Só endereços de site; "javascript:" e afins viram vazio. Já sai pronto para usar em atributo
function urlSegura(valor) {
  try {
    const url = new URL(String(valor ?? "").trim());
    return /^https?:$/.test(url.protocol) ? escapeHtml(url.href) : "";
  } catch (e) {
    return "";
  }
}

function corSegura(valor, padrao) {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(valor) ? valor : padrao;
}

function idSeguro(valor) {
  return /^\d+$/.test(valor) ? String(valor) : "";
}

// Garante o tipo de cada campo, para um arquivo malformado não quebrar a planilha
function normalizarRanking(dados) {
  const numero = v => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v))) ? null : Number(v);
  const texto = v => (typeof v === "string" || typeof v === "number") ? String(v) : "";
  dados.animes = dados.animes.filter(a => a && typeof a === "object");
  dados.animes.forEach(a => {
    ["nota_pessoal", "nota_mal", "nota_anilist", "ano", "episodios"].forEach(c => { a[c] = numero(a[c]); });
    ["titulo", "titulo_english", "formato", "estudio", "status", "temporada_id", "temporada_nome", "cover_url", "url_mal", "url_anilist",
      "streaming_url", "streaming_nome", "streaming_badge", "streaming_cor"].forEach(c => { a[c] = texto(a[c]); });
    a.generos = Array.isArray(a.generos) ? a.generos.map(texto).filter(Boolean) : [];
  });
  dados.totalObras = numero(dados.totalObras);
  if (!Array.isArray(dados.temporadas)) dados.temporadas = null;
}

// === Conta e acesso ===
// A agenda é só de quem conectou a conta neste navegador. Um link de ranking de outra pessoa (ou sem conta) mostra apenas a planilha.
const CHAVES_CONTA = ['googleToken', 'googleTokenExp', 'cachedBackupData', 'cachedBackupTime', 'cachedBackupFile'];
let tokenClient;
let accessToken = null;

const btnLogin = document.getElementById('btnLogin');
const lblStatus = document.getElementById('lblStatus');
const texto = (chave, ...valores) => valores.reduce((t, v, i) => t.replace(`{${i}}`, () => v), globalThis.I18n.t(chave));

const temConta = () => Boolean(accessToken || window.__ANISCHED_DATA);
const idDoMeuRanking = () => window.__ANISCHED_DATA?.publicRankingDriveFileId || "";
const idDoLink = () => obterParametroUrl("id") || obterParametroUrl("driveId") || "";
const linkDeOutraPessoa = () => Boolean(idDoLink()) && !(temConta() && idDoLink() === idDoMeuRanking());

function atualizarAcesso() {
  const conta = temConta();
  document.getElementById('abasTopo').hidden = !conta || linkDeOutraPessoa();
  document.getElementById('menuConta').hidden = !conta;
  document.getElementById('entrada').hidden = Boolean(window.__ANISCHED_DATA);
  document.getElementById('agendaConteudo').hidden = !window.__ANISCHED_DATA;
  btnLogin.hidden = Boolean(accessToken);
}

// Antes da agenda aparecer, o aviso fica no cartão de entrada; depois, na barra dela
function mostrarSync(estado, mensagem) {
  const sync = document.getElementById('sync');
  sync.dataset.estado = estado;
  document.getElementById('lblSync').innerText = mensagem;
  document.getElementById('btnReconectar').hidden = estado !== 'expirada';
  lblStatus.innerText = window.__ANISCHED_DATA ? "" : mensagem;
}

function dataDoBackup() {
  const data = new Date(localStorage.getItem('cachedBackupTime'));
  return isNaN(data) ? "" : data.toLocaleString(globalThis.I18n.currentLang, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

(async function iniciar() {
  // Espera só os componentes da página; o login do Google pode terminar de carregar depois
  await Promise.all([
    window.I18n.init(),
    Promise.race([customElements.whenDefined('sl-select'), new Promise(pronto => setTimeout(pronto, 5000))])
  ]);
  window.I18n.translatePage();

  const exp = parseInt(localStorage.getItem('googleTokenExp'));
  if (localStorage.getItem('googleToken') && Date.now() < exp) accessToken = localStorage.getItem('googleToken');

  // A cópia guardada aparece na hora; a nuvem é conferida em seguida
  try {
    const guardado = JSON.parse(localStorage.getItem('cachedBackupData'));
    if (guardado) processarConteudo(guardado);
  } catch (e) {
    console.error("Erro ao ler cache instantâneo:", e);
  }

  inicializarAbasENavegacao();
  if (accessToken) buscarArquivoBackup();
  else if (window.__ANISCHED_DATA) mostrarSync('expirada', texto('webapp_synced_at', dataDoBackup()));
})();

function entrarComGoogle(pedido) {
  if (!globalThis.google?.accounts?.oauth2) {
    mostrarSync('erro', texto('webapp_google_blocked'));
    return;
  }
  tokenClient ??= google.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPES,
    callback: (resposta) => {
      if (!resposta?.access_token) return;
      accessToken = resposta.access_token;
      // Guardado para não precisar entrar a cada F5 (vale cerca de 1 hora)
      localStorage.setItem('googleToken', accessToken);
      localStorage.setItem('googleTokenExp', Date.now() + (((resposta.expires_in || 3599) - 300) * 1000));
      atualizarAcesso();
      buscarArquivoBackup();
    }
  });
  tokenClient.requestAccessToken(pedido);
}

btnLogin.addEventListener('click', () => entrarComGoogle({ prompt: 'consent' }));
document.getElementById('btnReconectar').addEventListener('click', () => entrarComGoogle({ prompt: '' }));
document.getElementById('btnSair').addEventListener('click', () => {
  CHAVES_CONTA.forEach(chave => localStorage.removeItem(chave));
  window.location.replace(window.location.pathname);
});

async function buscarNoDrive(caminho) {
  const resposta = await fetch(`https://www.googleapis.com/drive/v3/files${caminho}`, { headers: { 'Authorization': `Bearer ${accessToken}` } });
  if (resposta.status === 401) {
    accessToken = null;
    localStorage.removeItem('googleToken');
    atualizarAcesso();
  }
  if (!resposta.ok) throw new Error(`Google Drive: ${resposta.status}`);
  return resposta.json();
}

async function buscarArquivoBackup() {
  mostrarSync('verificando', texto('webapp_checking_updates'));
  try {
    const { files } = await buscarNoDrive("?spaces=appDataFolder&q=name='anisched_backup.json'&fields=files(id,name,modifiedTime)");
    const arquivo = files?.[0];
    if (!arquivo) {
      // Outra conta, ainda sem backup: a agenda da anterior não pode continuar na tela
      if (window.__ANISCHED_DATA) {
        ['cachedBackupData', 'cachedBackupTime', 'cachedBackupFile'].forEach(chave => localStorage.removeItem(chave));
        window.__ANISCHED_DATA = null;
        atualizarAcesso();
      }
      mostrarSync('erro', texto('webapp_no_backup_yet'));
      return;
    }

    const arquivoGuardado = localStorage.getItem('cachedBackupFile');
    const igual = window.__ANISCHED_DATA && arquivoGuardado === arquivo.id
      && new Date(arquivo.modifiedTime) <= new Date(localStorage.getItem('cachedBackupTime'));
    if (!igual) {
      mostrarSync('verificando', texto('webapp_downloading'));
      const dados = await buscarNoDrive(`/${arquivo.id}?alt=media`);
      localStorage.setItem('cachedBackupData', JSON.stringify(dados));
      localStorage.setItem('cachedBackupTime', arquivo.modifiedTime);
      localStorage.setItem('cachedBackupFile', arquivo.id);
      processarConteudo(dados);
      // Agora se sabe qual ranking é seu: num link seu, a agenda passa a aparecer
      atualizarAcesso();
    }
    mostrarSync('ok', texto('webapp_synced_at', dataDoBackup()));
  } catch (error) {
    console.error(error);
    if (!accessToken && window.__ANISCHED_DATA) mostrarSync('expirada', texto('webapp_synced_at', dataDoBackup()));
    else if (window.__ANISCHED_DATA) mostrarSync('erro', texto('webapp_offline', dataDoBackup()));
    else mostrarSync('erro', texto('webapp_error_data'));
  }
}

// As cores valem como foram escolhidas; data-linha-* diz se o texto da linha deve ser escuro ou claro (agenda.css)
function aplicarCoresAgenda(config = {}) {
  const raiz = document.documentElement;
  Object.entries({ 1: config.corAgenda1, 2: config.corAgenda2, cinza: config.corAgendaExtra }).forEach(([nome, escolhida]) => {
    const cor = corSegura(escolhida, { 1: "#9cc2e5", 2: "#c6e0b4" }[nome]);
    if (!cor) { // sem cor extra escolhida, vale o cinza do tema
      raiz.style.removeProperty('--cor-agenda-cinza');
      raiz.style.removeProperty('--text-agenda-cinza');
      raiz.removeAttribute('data-linha-cinza');
      return;
    }
    const contraste = getContrastYIQ(cor);
    raiz.style.setProperty(`--cor-agenda-${nome}`, cor);
    raiz.style.setProperty(`--text-agenda-${nome}`, contraste);
    raiz.setAttribute(`data-linha-${nome}`, contraste === "#111" ? "clara" : "escura");
  });
}

function processarConteudo(jsonData) {
  try {
    aplicarCoresAgenda(jsonData.configuracoesUser);

    window.__ANISCHED_DATA = jsonData;
    window.__CONFIG_STREAMING = (jsonData.configuracoesUser && jsonData.configuracoesUser.streamingPrefs) 
      ? jsonData.configuracoesUser.streamingPrefs 
      : { hierarquia: ["Crunchyroll", "Netflix", "Amazon Prime Video", "HIDIVE", "Bilibili TV", "Hulu", "Disney Plus", "YouTube", "Abema", "OceanVeil", "OceanVeil (Unedited)"], ignorados: [], manualLinks: {} };
      
    const TODOS_STREAMINGS = ["Crunchyroll", "Netflix", "Amazon Prime Video", "HIDIVE", "Bilibili TV", "Hulu", "Disney Plus", "YouTube", "Abema", "OceanVeil", "OceanVeil (Unedited)"];
    TODOS_STREAMINGS.forEach(s => {
      if (!window.__CONFIG_STREAMING.hierarquia.includes(s) && !window.__CONFIG_STREAMING.ignorados.includes(s)) {
        window.__CONFIG_STREAMING.hierarquia.push(s);
      }
    });
    
    prepararSeletorTemporadas(jsonData);

  } catch (error) {
    console.error(error);
    mostrarSync('erro', texto('webapp_error_data'));
  }
}

const STREAMING_BADGES = {
  "Crunchyroll": { code: "CR", color: "#F47521" },
  "Netflix": { code: "NF", color: "#900000" },
  "Amazon Prime Video": { code: "AM", color: "#00A8E1" },
  "HIDIVE": { code: "HD", color: "#00B0F0" },
  "Bilibili TV": { code: "BL", color: "#00A1D6" },
  "Hulu": { code: "HL", color: "#1CE783" },
  "Disney Plus": { code: "DP", color: "#113CCF" },
  "YouTube": { code: "YT", color: "#FF0000" },
  "Abema": { code: "AB", color: "#33AA22" },
  "OceanVeil": { code: "OV", color: "#00a2a5" },
  "OceanVeil (Unedited)": { code: "OV", color: "#00a2a5" }
};

const NOMES_GENEROS_PT = {
  "Action": "Ação",
  "Adventure": "Aventura",
  "Comedy": "Comédia",
  "Drama": "Drama",
  "Sci-Fi": "Ficção Científica",
  "Fantasy": "Fantasia",
  "Slice of Life": "Slice of Life",
  "Romance": "Romance",
  "Mystery": "Mistério",
  "Supernatural": "Sobrenatural",
  "Psychological": "Psicológico",
  "Sports": "Esportes",
  "Thriller": "Suspense",
  "Horror": "Terror",
  "Mecha": "Mecha",
  "Music": "Música",
  "Ecchi": "Ecchi",
  "Mahou Shoujo": "Garotas Mágicas",
  "Award Winning": "Premiado",
  "Gourmet": "Culinária",
  "Suspense": "Suspense",
  "Historical": "Histórico",
  "Military": "Militar",
  "Parody": "Paródia",
  "Space": "Espacial",
  "Police": "Policial",
  "Martial Arts": "Artes Marciais",
  "Super Power": "Super Poderes",
  "Vampire": "Vampiros",
  "Isekai": "Isekai"
};

function formatarStatusAnime(rawStatus) {
  if (!rawStatus) return "";
  const s = String(rawStatus).trim().toLowerCase();
  if (s === "finished" || s === "finished_airing" || s === "finalizado") return "Finalizado";
  if (s === "releasing" || s === "currently_airing" || s === "em exibição" || s === "em lançamento") return "Em exibição";
  if (s === "not_yet_released" || s === "not_yet_aired" || s === "em breve") return "Em breve";
  if (s === "cancelled" || s === "cancelado") return "Cancelado";
  if (s === "hiatus" || s === "em pausa") return "Em pausa";
  return rawStatus.charAt(0).toUpperCase() + rawStatus.slice(1).toLowerCase();
}

const ABREV_DIAS = {
  "segunda": "SEG", "terca": "TER", "quarta": "QUA", 
  "quinta": "QUI", "sexta": "SEX", "sabado": "SAB", "domingo": "DOM", "extra": "EXT"
};

function obterMelhorStreaming(anime, configObj) {
  const defaultStreamings = ["Crunchyroll", "Netflix", "Amazon Prime Video", "HIDIVE", "Bilibili TV", "Hulu", "Disney Plus", "YouTube", "Abema", "OceanVeil", "OceanVeil (Unedited)"];
  if (!configObj) configObj = { hierarquia: defaultStreamings, ignorados: [], manualLinks: {} };
  
  const animeIdKeys = [
    anime.id_anilist ? `ani_${anime.id_anilist}` : null,
    anime.id ? `ani_${anime.id}` : null,
    anime.id_mal ? `mal_${anime.id_mal}` : null,
    anime.id_chave
  ].filter(Boolean);
  let linkOverride = null;
  if (configObj.manualLinks) {
    for (const k of animeIdKeys) {
      if (configObj.manualLinks[k]) {
        linkOverride = configObj.manualLinks[k];
        break;
      }
    }
  }
  
  if (linkOverride) {
    if (linkOverride.hide) return null;
    if (linkOverride.isManual || defaultStreamings.includes(linkOverride.site)) {
      return { 
        site: linkOverride.site, 
        url: linkOverride.url, 
        isManual: !!linkOverride.isManual,
        badgeCode: linkOverride.badgeCode,
        badgeColor: linkOverride.badgeColor
      };
    }
  }

  // Fallback para ler dados nativos (array de streams ou strings)
  const streamsParaVerificar = anime.streams || (anime.streaming ? anime.streaming.map(s => ({ site: s, url: '' })) : []);

  if (streamsParaVerificar.length > 0) {
    for (let i = 0; i < configObj.hierarquia.length; i++) {
      const prefsSite = configObj.hierarquia[i];
      if (configObj.ignorados.includes(prefsSite)) continue;

      const found = streamsParaVerificar.find(s => s.site === prefsSite);
      if (found) {
        return { site: found.site, url: found.url || '', isManual: false };
      }
    }
  }
  return null;
}

function criarElementoBadgeStreamingHtml(anime) {
  const melhor = obterMelhorStreaming(anime, window.__CONFIG_STREAMING);
  if (!melhor) return `<span class="anime-stream" title="${texto("webapp_no_license")}">NL</span>`;

  const padrao = STREAMING_BADGES[melhor.site] || { code: melhor.site.substring(0, 2).toUpperCase(), color: "#444444" };
  const codigo = (melhor.isManual && melhor.badgeCode) || padrao.code;
  const cor = melhor.isManual ? corSegura(melhor.badgeColor, padrao.color) : padrao.color;
  const dica = texto("tooltip_watch_on", melhor.site) + (melhor.isManual ? texto("tooltip_manual_stream") : "");
  const url = urlSegura(melhor.url);
  const atributos = `class="anime-stream${melhor.isManual ? " manual" : ""}" style="--stream-cor: ${cor}; --stream-texto: ${getContrastYIQ(cor)};" title="${escapeHtml(dica)}"`;
  return url
    ? `<a href="${url}" target="_blank" rel="noopener" ${atributos}>${escapeHtml(codigo)}</a>`
    : `<span ${atributos}>${escapeHtml(codigo)}</span>`;
}

function getContrastYIQ(hexcolor){
  if (!hexcolor) return 'white';
  hexcolor = hexcolor.replace("#", "");
  if (hexcolor.length === 3) {
    hexcolor = hexcolor.split('').map(c => c + c).join('');
  }
  const r = parseInt(hexcolor.substr(0,2),16);
  const g = parseInt(hexcolor.substr(2,2),16);
  const b = parseInt(hexcolor.substr(4,2),16);
  const yiq = ((r*299)+(g*587)+(b*114))/1000;
  return (yiq >= 128) ? '#111' : '#fff';
}

function capitalizar(str) {
  if (!str) return "";
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function getNomeAmigavelTemporada(key) {
  if (!key) return "Desconhecida";
  const map = {
    "spring": "Primavera",
    "summer": "Verão",
    "fall": "Outono",
    "winter": "Inverno"
  };
  const parts = key.split('_');
  if (parts.length === 2) {
    return `${map[parts[0]] || capitalizar(parts[0])} ${parts[1]}`;
  }
  return key;
}

const ESTACOES = {
  winter: { icone: "❄️", mes: "month_jan", ordem: 1 },
  spring: { icone: "🌸", mes: "month_apr", ordem: 2 },
  summer: { icone: "☀️", mes: "month_jul", ordem: 3 },
  fall: { icone: "🍂", mes: "month_oct", ordem: 4 }
};

function dadosDaTemporada(id) {
  const [estacao, ano] = id.split('_');
  const info = ESTACOES[estacao.toLowerCase()];
  return { id, ano, nome: capitalizar(estacao), icone: info?.icone || "", mes: info ? texto(info.mes) : "", ordem: info?.ordem || 0 };
}

function temporadaDeHoje() {
  const hoje = new Date();
  return `${["winter", "spring", "summer", "fall"][Math.floor(hoje.getMonth() / 3)]}_${hoje.getFullYear()}`;
}

let temporadaNaTela = null;

function prepararSeletorTemporadas(dados) {
  // Da mais nova para a mais antiga
  const temporadas = Object.keys(dados.cronogramaSemanal || {}).map(dadosDaTemporada)
    .sort((a, b) => (parseInt(b.ano) - parseInt(a.ano)) || (b.ordem - a.ordem));
  document.getElementById('btnAbrirGavetaTemporada').hidden = temporadas.length === 0;
  if (!temporadas.length) {
    document.getElementById('scheduleContainer').innerHTML = `<p class="painel-vazio">${texto('webapp_no_season_available')}</p>`;
    document.getElementById('premiereContainer').hidden = true;
    document.getElementById('rankingContainer').innerHTML = "";
    return;
  }

  // Uma atualização que chega com a página aberta não troca a temporada que você está vendo
  const existe = id => temporadas.some(t => t.id === id);
  const inicial = [temporadaNaTela, dados.temporadaAtiva].find(existe) || temporadas[0].id;
  mostrarTemporada(inicial, temporadas, dados);
}

function mostrarTemporada(id, temporadas, dados) {
  temporadaNaTela = id;
  const atual = dadosDaTemporada(id);
  document.getElementById('lblTemporada').innerHTML = `${escapeHtml(atual.nome)} ${escapeHtml(atual.ano)} <span class="temporada-mes">${atual.mes}</span>`;

  const lista = document.getElementById('containerBotoesTemporada');
  lista.innerHTML = '';
  [...new Set(temporadas.map(t => t.ano))].forEach(ano => {
    const grupo = document.createElement("div");
    grupo.className = "temporada-grupo";
    grupo.innerHTML = `<div class="temporada-ano">${escapeHtml(ano)}</div>`;
    temporadas.filter(t => t.ano === ano).forEach(temp => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "temporada-opcao";
      if (temp.id === id) {
        btn.classList.add("ativa");
        btn.setAttribute("aria-current", "true");
      }
      btn.innerHTML = `
        <span>${temp.icone}</span>
        <span class="temporada-nome">${escapeHtml(temp.nome)}</span>
        ${temp.id === temporadaDeHoje() ? `<span class="selo-hoje">${texto('season_now')}</span>` : ""}
        <span class="temporada-mes">${temp.mes}</span>`;
      btn.addEventListener("click", () => {
        document.getElementById('gavetaTemporada').hide();
        mostrarTemporada(temp.id, temporadas, dados);
      });
      grupo.appendChild(btn);
    });
    lista.appendChild(grupo);
  });

  renderizarCronogramaDaTemporada(id, dados);
  renderizarRankingDaTemporada(id, dados);
  renderizarListaEstreias(id, dados);
}

document.getElementById('btnAbrirGavetaTemporada').addEventListener('click', () => document.getElementById('gavetaTemporada').show());
document.getElementById('btnVirar').addEventListener('click', () => {
  const virado = document.getElementById('boardContainer').classList.toggle('flipped');
  document.getElementById('lblVirar').innerText = texto(virado ? 'nav_agenda' : 'webapp_ranking');
  document.getElementById('iconeVirar').name = virado ? 'calendar-week' : 'trophy';
});

const chaveDoAnime = anime => anime.id_anilist ? `ani_${anime.id_anilist}` : `mal_${anime.id_mal}`;
const tituloDoAnime = anime => anime.titulo || anime.titulo_romaji || anime.titulo_english || "Sem Título";
const listaDoDia = (dados, temporada, dia) => {
  const lista = dados.cronogramaSemanal?.[temporada]?.[dia];
  return Array.isArray(lista) ? lista.filter(Boolean) : [];
};
const DIAS_DA_AGENDA = [
  { id: 'domingo', nome: 'day_sun_full', cor: 'bg-azul' },
  { id: 'segunda', nome: 'day_mon_full', cor: 'bg-azul' },
  { id: 'terca', nome: 'day_tue_full', cor: 'bg-verde' },
  { id: 'quarta', nome: 'day_wed_full', cor: 'bg-azul' },
  { id: 'quinta', nome: 'day_thu_full', cor: 'bg-verde' },
  { id: 'sexta', nome: 'day_fri_full', cor: 'bg-azul' },
  { id: 'sabado', nome: 'day_sat_full', cor: 'bg-verde' },
  { id: 'extra', nome: 'day_ext_full', cor: 'bg-cinza' }
];

// Mesma conta da extensão: o que já foi ao ar é calculado pela data do próximo episódio
function episodiosDoAnime(anime, extra) {
  const numero = v => { const n = parseInt(v, 10); return isNaN(n) ? null : n; };
  let total = numero(anime.total_episodios || anime.episodes) || numero(extra.total_episodios || extra.episodes);
  let lancados = numero(anime.episodios_lancados) ?? numero(extra.episodios_lancados);
  const terminou = /^FINISHED/i.test(anime.status || extra.status || "");
  if (!total && terminou) total = lancados;

  const proximo = anime.next_airing_episode;
  if (proximo?.airingAt && numero(proximo.episode)) {
    const passados = Math.floor(Date.now() / 1000) - proximo.airingAt;
    if (passados >= 0) {
      lancados = numero(proximo.episode) + Math.floor(passados / 604800);
      if (total) lancados = Math.min(lancados, total);
    }
  }
  return { total, lancados, completo: total && lancados !== null ? lancados >= total : terminou };
}

const STATUS_DO_ANIME = {
  watching: { cor: "#4ade80", nome: "status_watching" },
  planning: { cor: "#60a5fa", nome: "status_planning" },
  completed: { cor: "#c084fc", nome: "status_completed" },
  paused: { cor: "#fbbf24", nome: "status_paused" },
  dropped: { cor: "#f87171", nome: "status_dropped" }
};
const NOMES_DE_STATUS = { current: "watching", plan_to_watch: "planning", on_hold: "paused" };

const lerDestacados = chave => {
  try { return JSON.parse(localStorage.getItem(chave) || "[]").map(String); } catch (e) { return []; }
};

// O horário é um botão: marca o anime em vermelho, e a marca fica guardada neste navegador
function ligarDestaque(linha, chave, id) {
  if (id && lerDestacados(chave).includes(id)) linha.classList.add('destacado');
  const botao = linha.querySelector('.anime-hora');
  botao.setAttribute('aria-pressed', linha.classList.contains('destacado'));
  botao.addEventListener('click', () => {
    const marcado = linha.classList.toggle('destacado');
    botao.setAttribute('aria-pressed', marcado);
    if (!id) return;
    const outros = lerDestacados(chave).filter(x => x !== id);
    localStorage.setItem(chave, JSON.stringify(marcado ? [...outros, id] : outros));
  });
}

function linkRastreador(site, id) {
  const { url, icone } = site === "MAL"
    ? { url: "https://myanimelist.net/anime/", icone: "https://myanimelist.net/favicon.ico" }
    : { url: "https://anilist.co/anime/", icone: "https://anilist.co/img/icons/favicon-32x32.png" };
  return idSeguro(id) && `<a href="${url}${id}" target="_blank" rel="noopener" title="${texto('tooltip_open_with', site)}" class="link-rastreador"><img src="${icone}" alt="${site}"></a>`;
}

function renderizarCronogramaDaTemporada(temporada, dados) {
  const container = document.getElementById('scheduleContainer');
  container.innerHTML = '';
  const mapa = dados.mapaDeIds || {};
  const rastreador = dados.configuracoesUser?.rastreadorPrincipal === "mal" ? "mal" : "anilist";
  const hoje = new Date().getDay();
  let quantidade = 0;

  // A semana começa na segunda; "Sem dia fixo" fica por último
  [1, 2, 3, 4, 5, 6, 0, 7].forEach(indice => {
    const dia = DIAS_DA_AGENDA[indice];
    const animes = listaDoDia(dados, temporada, dia.id);
    if (!animes.length) return;
    quantidade += animes.length;

    const linha = document.createElement("div");
    linha.className = `linha-dia${dia.id === "extra" ? " linha-extra" : ""}${indice === hoje ? " linha-hoje" : ""}`;
    linha.innerHTML = `
      <div class="celula-dia ${dia.cor}"><span>${texto(dia.nome).replace("-Feira", "")}</span>${indice === hoje ? `<span class="selo-hoje">${texto('webapp_today_short')}</span>` : ""}</div>
      <div class="container-slots ${dia.cor}"></div>`;

    animes.forEach(original => {
      const extra = mapa[`ani_${original.id_anilist}`] || mapa[`mal_${original.id_mal}`] || {};
      const anime = { ...original, ...extra };
      const titulo = tituloDoAnime(anime);

      // No dia em que vai ao ar, a hora; nos outros, o dia oficial (ex.: SEG)
      let hora = anime.dia_transmissao ? (ABREV_DIAS[anime.dia_transmissao] || anime.dia_transmissao) : anime.hora_estreia;
      if (dia.id === anime.dia_transmissao && anime.hora_estreia) hora = anime.hora_estreia;

      const idLista = rastreador === "mal" ? anime.id_mal : anime.id_anilist;
      const statusSalvo = String(dados.statusAnimes?.[rastreador]?.[idLista] || "").toLowerCase();
      const status = STATUS_DO_ANIME[NOMES_DE_STATUS[statusSalvo] || statusSalvo];
      const vistos = parseInt(dados.progressAnimes?.[rastreador]?.[idLista], 10) || 0;
      const { total, lancados, completo } = episodiosDoAnime(original, extra);
      const doOutroLado = total && lancados >= total ? total : `${lancados ?? "?"}/${total || "?"}`;

      const slot = document.createElement("div");
      slot.className = "slot-anime";
      slot.innerHTML = `
        <button type="button" class="anime-hora" title="${texto('webapp_highlight')}">${escapeHtml(hora || "")}</button>
        <span class="anime-status" ${status ? `style="--cor-status: ${status.cor}" title="${texto(status.nome)}"` : ""}></span>
        <span class="anime-titulo" title="${escapeHtml(titulo)}">${escapeHtml(titulo)}</span>
        <span class="atalhos-rastreador">${linkRastreador("MAL", anime.id_mal)}${linkRastreador("AniList", anime.id_anilist)}</span>
        <span class="anime-eps${completo ? " completo" : ""}">
          <span class="vistos${lancados !== null && vistos < lancados ? " atrasado" : ""}" title="${texto('watched_episodes')}">${vistos}</span>
          <span class="lancados" title="${texto('webapp_released_total')}">${doOutroLado}</span>
        </span>
        ${criarElementoBadgeStreamingHtml(anime)}`;
      ligarDestaque(slot, "animesDestacados", idSeguro(anime.id_anilist || anime.id_mal));
      linha.lastElementChild.appendChild(slot);
    });
    container.appendChild(linha);
  });

  document.getElementById('lblTotalAgenda').innerText = quantidade ? texto('webapp_anime_count', quantidade) : "";
  if (!quantidade) container.innerHTML = `<p class="painel-vazio">${texto('webapp_no_animes')}</p>`;
}

function renderizarRankingDaTemporada(temporada, dados) {
  const container = document.getElementById('rankingContainer');
  container.innerHTML = '';
  const notas = dados.notasPessoais || {};
  const animes = {};
  DIAS_DA_AGENDA.forEach(dia => listaDoDia(dados, temporada, dia.id).forEach(anime => { animes[chaveDoAnime(anime)] = anime; }));

  // Maior nota no topo; no empate, vale a ordem definida na extensão
  const valor = id => { const n = parseFloat(notas[id]); return isNaN(n) ? -1 : n; };
  const ordem = Array.isArray(dados.rankingPorTemporada?.[temporada]) ? dados.rankingPorTemporada[temporada] : [];
  const lista = ordem.filter(id => animes[id]).sort((a, b) => valor(b) - valor(a));
  if (!lista.length) {
    container.innerHTML = `<p class="painel-vazio">${texto('webapp_no_ranking')}</p>`;
    return;
  }

  lista.forEach((id, i) => {
    const anime = animes[id];
    const nota = valor(id);
    const externa = (site, idSite, pontos) => idSeguro(idSite) && pontos !== null
      ? linkRastreador(site, idSite).replace(' class="link-rastreador"', '').replace('</a>', `${pontos}</a>`) : "";
    const mal = parseFloat(anime.score_mal), al = parseFloat(anime.score_anilist);

    const item = document.createElement("div");
    item.className = "rank-item";
    if (nota > 0) item.dataset.faixa = nota >= 6 ? Math.min(9, Math.floor(nota)) : "baixa";
    item.innerHTML = `
      <span class="rank-pos">${i + 1}</span>
      <div class="rank-info">
        <div class="rank-titulo">${escapeHtml(tituloDoAnime(anime))}</div>
        <div class="rank-externas">${externa("MAL", anime.id_mal, mal > 0 ? mal.toFixed(2) : null)}${externa("AniList", anime.id_anilist, al > 0 ? `${al}%` : null)}</div>
      </div>
      <span class="rank-nota" title="${texto('spreadsheet_col_my_score')}">${nota >= 0 ? escapeHtml(notas[id]) : "–"}</span>`;
    container.appendChild(item);
  });
}

function renderizarListaEstreias(temporada, dados) {
  const minutos = hora => { const [h, m] = String(hora || "").split(':').map(Number); return (h * 60 + m) || 0; };
  const dia = data => { const [d, m, a] = String(data).split('/').map(Number); return new Date(a, m - 1, d).getTime() || 0; };
  const animes = DIAS_DA_AGENDA.flatMap(d => listaDoDia(dados, temporada, d.id))
    .filter(anime => anime.data_estreia && !anime.isManual)
    .sort((a, b) => (dia(a.data_estreia) - dia(b.data_estreia)) || (minutos(a.hora_estreia) - minutos(b.hora_estreia)));

  document.getElementById('premiereContainer').hidden = !animes.length;
  const lista = document.getElementById('listaEstreias');
  lista.innerHTML = '';

  const hoje = new Date().setHours(0, 0, 0, 0);
  const grupos = new Map();
  animes.forEach(anime => {
    const data = String(anime.data_estreia);
    if (!grupos.has(data)) {
      const ehHoje = dia(data) === hoje;
      const grupo = document.createElement('div');
      grupo.className = `estreia-dia${ehHoje ? " hoje" : ""}`;
      grupo.innerHTML = `<div class="estreia-data">${escapeHtml(data.substring(0, 5))}${ehHoje ? `<span class="selo-hoje">${texto('webapp_today_short')}</span>` : ""}</div>`;
      grupos.set(data, grupo);
      lista.appendChild(grupo);
    }
    const titulo = tituloDoAnime(anime);
    const item = document.createElement('div');
    item.className = 'estreia-item';
    item.innerHTML = `
      <button type="button" class="anime-hora" title="${texto('webapp_highlight')}">${escapeHtml(anime.hora_estreia || "--:--")}</button>
      <span class="anime-titulo" title="${escapeHtml(titulo)}">${escapeHtml(titulo)}</span>`;
    ligarDestaque(item, "estreiasDestacadas", idSeguro(anime.id_anilist || anime.id_mal));
    grupos.get(data).appendChild(item);
  });
}

// ==========================================
// MOTOR DA PLANILHA AVANÇADA (EXCEL-LIKE)
// ==========================================
let rankingGlobalData = null;
let rankingObrasFiltradas = [];
let ordenacaoAtual = { coluna: "rank_geral", direcao: "asc" };
let generosFiltroAtivos = new Set();

function obterParametroUrl(nome) {
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.has(nome)) return urlParams.get(nome);

  const hash = window.location.hash || "";
  if (hash.includes("?")) {
    const hashParams = new URLSearchParams(hash.substring(hash.indexOf("?")));
    if (hashParams.has(nome)) return hashParams.get(nome);
  }
  return null;
}

function alternarAba(abaId) {
  // Num link de outra pessoa só existe a planilha
  const planilha = abaId === "rankings" || linkDeOutraPessoa();
  atualizarAcesso();
  [["tabBtnAgenda", !planilha], ["tabBtnRankings", planilha]].forEach(([id, ativa]) => {
    const aba = document.getElementById(id);
    aba.classList.toggle("ativa", ativa);
    if (ativa) aba.setAttribute("aria-current", "page"); else aba.removeAttribute("aria-current");
  });
  document.getElementById("viewAgenda").hidden = planilha;
  document.getElementById("viewRankings").style.display = planilha ? "block" : "none";
  if (!planilha) return;

  const id = idDoLink() || (!rankingGlobalData && (idDoMeuRanking() || localStorage.getItem('ultimo_ranking_id')));
  if (id) {
    carregarPlanilhaRanking(id);
  } else if (!rankingGlobalData) {
    document.getElementById("spreadsheetInputPrompt").style.display = "block";
    document.getElementById("spreadsheetLoading").style.display = "none";
    document.getElementById("spreadsheetContent").style.display = "none";
  }
}

function abaDoEndereco() {
  const hash = window.location.hash || "";
  alternarAba(hash.startsWith("#/agenda") || !(idDoLink() || hash.startsWith("#/rankings")) ? "agenda" : "rankings");
}

function inicializarAbasENavegacao() {
  document.getElementById("tabBtnAgenda").addEventListener("click", () => { window.location.hash = "#/agenda"; });
  document.getElementById("tabBtnRankings").addEventListener("click", () => {
    window.location.hash = idDoMeuRanking() ? `#/rankings?id=${encodeURIComponent(idDoMeuRanking())}` : "#/rankings";
  });
  window.addEventListener("hashchange", abaDoEndereco);
  configurarEventosPlanilha();
  abaDoEndereco();
}

async function carregarPlanilhaRanking(fileId) {
  if (!fileId) return;

  const loadingEl = document.getElementById("spreadsheetLoading");
  const contentEl = document.getElementById("spreadsheetContent");
  const promptEl = document.getElementById("spreadsheetInputPrompt");
  const errorEl = document.getElementById("spreadsheetErrorContainer");
  const errorMsgEl = document.getElementById("spreadsheetErrorMessage");

  if (loadingEl) loadingEl.style.display = "block";
  if (contentEl) contentEl.style.display = "none";
  if (promptEl) promptEl.style.display = "none";
  if (errorEl) errorEl.style.display = "none";

  const cacheKey = `cached_ranking_${fileId}`;
  const cachedDataStr = localStorage.getItem(cacheKey);
  if (cachedDataStr) {
    try {
      const parsed = JSON.parse(cachedDataStr);
      rankingGlobalData = parsed;
      renderizarPlanilha(parsed);
    } catch(e) {}
  }

  try {
    if (!/^[\w-]+$/.test(fileId)) throw new Error("ID de ranking inválido.");
    let jsonBaixado = null;

    // 1. Tentar com accessToken se autenticado no Leitor Web
    if (accessToken) {
      try {
        const respDrive = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
          headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        if (respDrive.ok) {
          jsonBaixado = await respDrive.json();
        }
      } catch(eDrive) {
        console.warn("[Rankings] Fetch direto com token falhou:", eDrive);
      }
    }

    // 2. Tentar com Google API Key (se declarada no topo ou salva no localStorage)
    const apiKey = GOOGLE_API_KEY || localStorage.getItem('anisched_google_api_key');
    if (!jsonBaixado && apiKey) {
      try {
        const respDriveKey = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${apiKey}`);
        if (respDriveKey.ok) {
          jsonBaixado = await respDriveKey.json();
        } else {
          console.warn(`[Drive API] Requisição com API Key retornou status ${respDriveKey.status}`);
        }
      } catch(eKey) {
        console.warn("[Drive API] Falha com API Key:", eKey);
      }
    }

    // 3. Tentar com Google Apps Script se configurado
    const appsScriptUrl = GOOGLE_APPS_SCRIPT_URL || localStorage.getItem('anisched_apps_script_url');
    if (!jsonBaixado && appsScriptUrl) {
      try {
        const respScript = await fetch(`${appsScriptUrl}?id=${fileId}`);
        if (respScript.ok) {
          jsonBaixado = await respScript.json();
        }
      } catch(eScript) {
        console.warn("[Apps Script] Falha:", eScript);
      }
    }

    // 4. Tentar fetch direto (caso navegador ou extensão tenha suporte/CORS)
    if (!jsonBaixado) {
      try {
        const directResp = await fetch(`https://drive.google.com/uc?export=download&id=${fileId}`);
        if (directResp.ok) {
          jsonBaixado = await directResp.json();
        }
      } catch(eDirect) {}
    }

    // 5. Tentar relays públicos com timeout curto de 5s para não travar
    if (!jsonBaixado) {
      const downloadDriveUrl = `https://drive.google.com/uc?export=download&id=${fileId}`;
      const proxyEndpoints = [
        `https://corsproxy.io/?url=${encodeURIComponent(downloadDriveUrl)}`,
        `https://api.allorigins.win/raw?url=${encodeURIComponent(downloadDriveUrl)}`,
        `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(downloadDriveUrl)}`
      ];

      for (const pUrl of proxyEndpoints) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5000);
          const resp = await fetch(pUrl, { signal: controller.signal });
          clearTimeout(timer);
          if (resp.ok) {
            const data = await resp.json();
            if (data && Array.isArray(data.animes)) {
              jsonBaixado = data;
              break;
            }
          }
        } catch(eProxy) {}
      }
    }

    if (!jsonBaixado || !Array.isArray(jsonBaixado.animes)) {
      throw new Error("Não foi possível carregar os dados do arquivo de ranking público.");
    }

    localStorage.setItem(cacheKey, JSON.stringify(jsonBaixado));
    localStorage.setItem('ultimo_ranking_id', fileId);

    rankingGlobalData = jsonBaixado;
    renderizarPlanilha(jsonBaixado);
  } catch (erro) {
    console.error("Erro ao carregar planilha de rankings:", erro);
    if (!cachedDataStr) {
      if (loadingEl) loadingEl.style.display = "none";
      if (contentEl) contentEl.style.display = "none";
      if (errorEl) {
        errorEl.style.display = "block";
        if (errorMsgEl) {
          errorMsgEl.innerText = "O arquivo não pôde ser baixado do Google Drive. Possíveis causas: 1) O arquivo ainda não tem permissão pública ('Qualquer pessoa com o link'); 2) A sua rede bloqueou o acesso a proxies (comum em redes corporativas com firewall Sophos/Fortinet).";
        }
      } else if (promptEl) {
        promptEl.style.display = "block";
      }
    }
  }
}

function obterPesoTemporada(nome) {
  if (!nome) return 0;
  const n = String(nome).toLowerCase();
  if (n.includes("outono") || n.includes("fall")) return 4;
  if (n.includes("verão") || n.includes("verao") || n.includes("summer")) return 3;
  if (n.includes("primavera") || n.includes("spring")) return 2;
  if (n.includes("inverno") || n.includes("winter")) return 1;
  return 0;
}

function obterMesesTemporada(nome) {
  if (!nome) return "";
  const n = String(nome).toLowerCase();
  if (n.includes("inverno") || n.includes("winter")) return "Jan - Mar";
  if (n.includes("primavera") || n.includes("spring")) return "Abr - Jun";
  if (n.includes("verão") || n.includes("verao") || n.includes("summer")) return "Jul - Set";
  if (n.includes("outono") || n.includes("fall")) return "Out - Dez";
  return "";
}

function renderizarPlanilha(dados) {
  const loadingEl = document.getElementById("spreadsheetLoading");
  const contentEl = document.getElementById("spreadsheetContent");
  const promptEl = document.getElementById("spreadsheetInputPrompt");

  normalizarRanking(dados);

  if (loadingEl) loadingEl.style.display = "none";
  if (promptEl) promptEl.style.display = "none";
  if (contentEl) contentEl.style.display = "block";

  // Reconcilia e garante que o rank_temporada siga rigorosamente maior nota primeiro dentro de cada temporada
  if (dados && Array.isArray(dados.animes)) {
    const animesPorTemp = new Map();
    dados.animes.forEach(a => {
      const tId = a.temporada_id || a.temporada_nome || "sem_temp";
      if (!animesPorTemp.has(tId)) animesPorTemp.set(tId, []);
      animesPorTemp.get(tId).push(a);
    });

    animesPorTemp.forEach(lista => {
      lista.sort((a, b) => {
        const temA = a.nota_pessoal !== null && a.nota_pessoal !== undefined && !isNaN(a.nota_pessoal);
        const temB = b.nota_pessoal !== null && b.nota_pessoal !== undefined && !isNaN(b.nota_pessoal);
        if (temA && !temB) return -1;
        if (!temA && temB) return 1;
        if (!temA && !temB) return (a.titulo || "").localeCompare(b.titulo || "");
        if (b.nota_pessoal !== a.nota_pessoal) return b.nota_pessoal - a.nota_pessoal;
        return (a.rank_temporada || 9999) - (b.rank_temporada || 9999);
      });

      let rCounter = 1;
      lista.forEach(a => {
        const temNota = a.nota_pessoal !== null && a.nota_pessoal !== undefined && !isNaN(a.nota_pessoal);
        if (temNota) {
          a.rank_temporada = rCounter++;
        } else {
          a.rank_temporada = null;
        }
      });
    });
  }

  const statTotal = document.getElementById("statTotalObras");
  const statMedia = document.getElementById("statMediaNotas");
  const statTemps = document.getElementById("statTotalTemporadas");

  if (statTotal) statTotal.innerText = dados.totalObras || dados.animes.length;
  
  if (statMedia) {
    const animesComNota = (dados.animes || []).filter(a => a.nota_pessoal !== null && a.nota_pessoal !== undefined);
    if (animesComNota.length > 0) {
      const soma = animesComNota.reduce((acc, a) => acc + a.nota_pessoal, 0);
      statMedia.innerText = (soma / animesComNota.length).toFixed(1);
    } else {
      statMedia.innerText = "--";
    }
  }

  if (statTemps) {
    statTemps.innerText = dados.temporadas ? dados.temporadas.length : "--";
  }

  const filtroTemporada = document.getElementById("filtroTemporada");
  if (filtroTemporada && filtroTemporada.querySelectorAll("sl-option").length <= 1) {
    const tempsUnicas = new Set();
    (dados.animes || []).forEach(a => {
      if (a.temporada_nome) tempsUnicas.add(JSON.stringify({ id: a.temporada_id, nome: a.temporada_nome, ano: a.ano }));
    });
    
    const listaTemps = Array.from(tempsUnicas).map(s => JSON.parse(s));
    listaTemps.sort((a, b) => {
      const anoA = a.ano || (parseInt(String(a.nome).replace(/\D/g, ''), 10) || 0);
      const anoB = b.ano || (parseInt(String(b.nome).replace(/\D/g, ''), 10) || 0);
      if (anoA !== anoB) return anoB - anoA;
      return obterPesoTemporada(b.nome) - obterPesoTemporada(a.nome);
    });

    listaTemps.forEach(t => {
      const opt = document.createElement("sl-option");
      opt.value = t.id;
      const meses = obterMesesTemporada(t.nome);
      if (meses) {
        opt.innerHTML = `
          <div style="display: flex; justify-content: space-between; align-items: center; width: 100%; gap: 12px;">
            <span style="font-weight: 500;">${escapeHtml(t.nome)}</span>
            <span class="season-months-pill">${meses}</span>
          </div>
        `;
        opt.getTextLabel = () => `${t.nome} · ${meses}`;
      } else {
        opt.innerText = t.nome;
      }
      filtroTemporada.appendChild(opt);
    });
  }

  const filtroGenero = document.getElementById("filtroGenero");
  if (filtroGenero && filtroGenero.querySelectorAll("sl-option").length <= 1) {
    const generosSet = new Set();
    (dados.animes || []).forEach(a => {
      (a.generos || []).forEach(g => generosSet.add(g));
    });
    Array.from(generosSet).sort((a, b) => {
      const rotA = NOMES_GENEROS_PT[a] || a;
      const rotB = NOMES_GENEROS_PT[b] || b;
      return rotA.localeCompare(rotB);
    }).forEach(g => {
      const opt = document.createElement("sl-option");
      opt.value = g;
      opt.innerText = NOMES_GENEROS_PT[g] || g;
      filtroGenero.appendChild(opt);
    });
  }

  const filtroStreaming = document.getElementById("filtroStreaming");
  if (filtroStreaming && filtroStreaming.querySelectorAll("sl-option").length <= 1) {
    const streamingsSet = new Set();
    (dados.animes || []).forEach(a => {
      if (a.streaming_nome) streamingsSet.add(a.streaming_nome);
    });
    Array.from(streamingsSet).sort().forEach(s => {
      const opt = document.createElement("sl-option");
      opt.value = s;
      opt.innerText = s;
      filtroStreaming.appendChild(opt);
    });
  }

  aplicarFiltrosEOrdenacao();
}

function atualizarVisualFiltroGeneros() {
  const container = document.getElementById("containerGenerosAtivos");
  const listaChips = document.getElementById("listaChipsGenerosAtivos");
  const selG = document.getElementById("filtroGenero");

  if (!container || !listaChips) return;

  if (generosFiltroAtivos.size === 0) {
    container.style.display = "none";
    listaChips.innerHTML = "";
    if (selG) selG.value = "todos";
  } else {
    container.style.display = "flex";
    listaChips.innerHTML = "";

    Array.from(generosFiltroAtivos).forEach(gen => {
      const rotulo = (typeof NOMES_GENEROS_PT !== "undefined" && NOMES_GENEROS_PT[gen]) ? NOMES_GENEROS_PT[gen] : gen;
      const pill = document.createElement("span");
      pill.className = "active-genre-pill";
      pill.innerHTML = `<span>${escapeHtml(rotulo)}</span> <sl-icon name="x-circle-fill" style="font-size: 12px;"></sl-icon>`;
      pill.title = `Remover ${rotulo} do filtro`;
      pill.onclick = () => {
        generosFiltroAtivos.delete(gen);
        atualizarVisualFiltroGeneros();
        aplicarFiltrosEOrdenacao();
      };
      listaChips.appendChild(pill);
    });

    if (generosFiltroAtivos.size > 1) {
      const btnLimparTodos = document.createElement("span");
      btnLimparTodos.style.fontSize = "11px";
      btnLimparTodos.style.color = "var(--text-muted)";
      btnLimparTodos.style.textDecoration = "underline";
      btnLimparTodos.style.cursor = "pointer";
      btnLimparTodos.style.marginLeft = "4px";
      btnLimparTodos.innerText = "Limpar gêneros";
      btnLimparTodos.onclick = () => {
        generosFiltroAtivos.clear();
        atualizarVisualFiltroGeneros();
        aplicarFiltrosEOrdenacao();
      };
      listaChips.appendChild(btnLimparTodos);
    }

    if (selG) {
      if (generosFiltroAtivos.size === 1) {
        selG.value = Array.from(generosFiltroAtivos)[0];
      } else {
        selG.value = "todos";
      }
    }
  }
}

function aplicarFiltrosEOrdenacao() {
  if (!rankingGlobalData || !Array.isArray(rankingGlobalData.animes)) return;

  const txtBusca = (document.getElementById("filtroTexto")?.value || "").toLowerCase().trim();
  const selTemp = document.getElementById("filtroTemporada")?.value || "todas";
  const selNota = document.getElementById("filtroNota")?.value || "todas";
  const selStream = document.getElementById("filtroStreaming")?.value || "todos";

  const elTemp = document.getElementById("filtroTemporada");
  const elNota = document.getElementById("filtroNota");
  const elStream = document.getElementById("filtroStreaming");
  const elGen = document.getElementById("filtroGenero");
  const btnLimpar = document.getElementById("btnLimparFiltros");

  if (elTemp) elTemp.classList.toggle("filter-has-value", selTemp !== "todas");
  if (elNota) elNota.classList.toggle("filter-has-value", selNota !== "todas");
  if (elStream) elStream.classList.toggle("filter-has-value", selStream !== "todos");
  if (elGen) elGen.classList.toggle("filter-has-value", generosFiltroAtivos.size > 0);

  const hasFiltrosAtivos = Boolean(
    txtBusca || 
    selTemp !== "todas" || 
    selNota !== "todas" || 
    selStream !== "todos" || 
    generosFiltroAtivos.size > 0
  );
  if (btnLimpar) btnLimpar.classList.toggle("visible-active", hasFiltrosAtivos);

  rankingObrasFiltradas = rankingGlobalData.animes.filter(a => {
    if (txtBusca) {
      const matchTitulo = (a.titulo || "").toLowerCase().includes(txtBusca);
      const matchTituloEn = (a.titulo_english || "").toLowerCase().includes(txtBusca);
      const matchEstudio = (a.estudio || "").toLowerCase().includes(txtBusca);
      if (!matchTitulo && !matchTituloEn && !matchEstudio) return false;
    }

    if (selTemp !== "todas") {
      if (a.temporada_id !== selTemp && a.temporada_nome !== selTemp) return false;
    }

    // Filtro Multi-Gênero (Interseção: a obra deve conter TODOS os gêneros selecionados)
    if (generosFiltroAtivos.size > 0) {
      if (!Array.isArray(a.generos) || a.generos.length === 0) return false;
      const contemTodos = Array.from(generosFiltroAtivos).every(g => a.generos.includes(g));
      if (!contemTodos) return false;
    }

    if (selNota === "10") {
      if (a.nota_pessoal !== 10) return false;
    } else if (selNota === "9") {
      if (a.nota_pessoal === null || a.nota_pessoal < 9) return false;
    } else if (selNota === "8") {
      if (a.nota_pessoal === null || a.nota_pessoal < 8) return false;
    } else if (selNota === "7") {
      if (a.nota_pessoal === null || a.nota_pessoal < 7) return false;
    } else if (selNota === "com_nota") {
      if (a.nota_pessoal === null || a.nota_pessoal === undefined) return false;
    } else if (selNota === "sem_nota") {
      if (a.nota_pessoal !== null && a.nota_pessoal !== undefined) return false;
    }

    if (selStream !== "todos") {
      if (a.streaming_nome !== selStream) return false;
    }

    return true;
  });

  // Ordenação Base / Mestre para calcular o ranking dinâmico na visão atual
  // Prioriza 100% as notas e rankings definidos pelo usuário (sem notas públicas)
  rankingObrasFiltradas.sort((a, b) => {
    const temNotaA = a.nota_pessoal !== null && a.nota_pessoal !== undefined && !isNaN(a.nota_pessoal);
    const temNotaB = b.nota_pessoal !== null && b.nota_pessoal !== undefined && !isNaN(b.nota_pessoal);

    // Obras sem nota vão SEMPRE para o final
    if (temNotaA && !temNotaB) return -1;
    if (!temNotaA && temNotaB) return 1;
    if (!temNotaA && !temNotaB) return (a.titulo || "").localeCompare(b.titulo || "");

    // 1º Critério Absoluto: Sua Nota decrescente (10 > 9 > 8 > 7 > 6...)
    if (b.nota_pessoal !== a.nota_pessoal) {
      return b.nota_pessoal - a.nota_pessoal;
    }

    // 2º Critério: Desempate pela colocação na temporada (o melhor rankeado na temporada vem na frente)
    const rA = (a.rank_temporada !== null && a.rank_temporada !== undefined) ? a.rank_temporada : 9999;
    const rB = (b.rank_temporada !== null && b.rank_temporada !== undefined) ? b.rank_temporada : 9999;
    if (rA !== rB) return rA - rB;

    // 3º: Desempate cronológico (temporada e ano mais recente)
    const anoA = a.ano || 0;
    const anoB = b.ano || 0;
    if (anoA !== anoB) return anoB - anoA;

    const pesoA = obterPesoTemporada(a.temporada_nome);
    const pesoB = obterPesoTemporada(b.temporada_nome);
    if (pesoA !== pesoB) return pesoB - pesoA;

    // 4º: Alfabético
    return (a.titulo || "").localeCompare(b.titulo || "");
  });

  // Atribui o ranking sequencial ativo (1º, 2º, 3º...) sem pular números
  let rankSeqCounter = 1;
  rankingObrasFiltradas.forEach(obra => {
    const temNota = obra.nota_pessoal !== null && obra.nota_pessoal !== undefined && !isNaN(obra.nota_pessoal);
    if (temNota) {
      obra.rank_ativo = rankSeqCounter++;
    } else {
      obra.rank_ativo = null;
    }
  });

  const col = ordenacaoAtual.coluna;
  const dir = ordenacaoAtual.direcao === "asc" ? 1 : -1;

  // Se a coluna for rank_geral e asc, já está perfeitamente ordenado pelo Master Rank!
  if (col !== "rank_geral" || dir !== 1) {
    rankingObrasFiltradas.sort((a, b) => {
      const temNotaA = a.nota_pessoal !== null && a.nota_pessoal !== undefined && !isNaN(a.nota_pessoal);
      const temNotaB = b.nota_pessoal !== null && b.nota_pessoal !== undefined && !isNaN(b.nota_pessoal);

      if (col === "rank_geral") {
        if (temNotaA && !temNotaB) return -1;
        if (!temNotaA && temNotaB) return 1;
        if (!temNotaA && !temNotaB) return (a.titulo || "").localeCompare(b.titulo || "");
        return (a.rank_ativo - b.rank_ativo) * dir;
      }

      if (col === "nota_pessoal") {
        if (temNotaA && !temNotaB) return -1;
        if (!temNotaA && temNotaB) return 1;
        if (!temNotaA && !temNotaB) return (a.titulo || "").localeCompare(b.titulo || "");

        if (a.nota_pessoal !== b.nota_pessoal) {
          return (a.nota_pessoal - b.nota_pessoal) * dir;
        }

        // Desempate inteligente (totalmente desvinculado de nota pública)
        const rA = (a.rank_temporada !== null && a.rank_temporada !== undefined) ? a.rank_temporada : 9999;
        const rB = (b.rank_temporada !== null && b.rank_temporada !== undefined) ? b.rank_temporada : 9999;
        if (rA !== rB) return rA - rB;

        const anoA = a.ano || 0;
        const anoB = b.ano || 0;
        if (anoA !== anoB) return anoB - anoA;

        return (a.titulo || "").localeCompare(b.titulo || "");
      }

      if (col === "temporada") {
        const anoA = a.ano || 0;
        const anoB = b.ano || 0;
        if (anoA !== anoB) return (anoA - anoB) * dir;

        const pA = obterPesoTemporada(a.temporada_nome);
        const pB = obterPesoTemporada(b.temporada_nome);
        if (pA !== pB) return (pA - pB) * dir;

        // Dentro da mesma temporada, respeita a colocação da temporada
        if (temNotaA && !temNotaB) return -1;
        if (!temNotaA && temNotaB) return 1;
        const rA = (a.rank_temporada !== null && a.rank_temporada !== undefined) ? a.rank_temporada : 9999;
        const rB = (b.rank_temporada !== null && b.rank_temporada !== undefined) ? b.rank_temporada : 9999;
        if (rA !== rB) return rA - rB;

        return (a.titulo || "").localeCompare(b.titulo || "");
      }

      if (col === "nota_publica") {
        const pA = (a.nota_mal !== null && a.nota_mal !== undefined) ? a.nota_mal : ((a.nota_anilist !== null && a.nota_anilist !== undefined) ? a.nota_anilist : null);
        const pB = (b.nota_mal !== null && b.nota_mal !== undefined) ? b.nota_mal : ((b.nota_anilist !== null && b.nota_anilist !== undefined) ? b.nota_anilist : null);

        if (pA !== null && pB === null) return -1;
        if (pA === null && pB !== null) return 1;
        if (pA === null && pB === null) return (a.titulo || "").localeCompare(b.titulo || "");

        if (pA !== pB) return (pA - pB) * dir;
        return (a.titulo || "").localeCompare(b.titulo || "");
      }

      if (col === "titulo") {
        return (a.titulo || "").localeCompare(b.titulo || "") * dir;
      }

      if (col === "episodios") {
        const epA = a.episodios || 0;
        const epB = b.episodios || 0;
        if (epA !== epB) return (epA - epB) * dir;
        return (a.titulo || "").localeCompare(b.titulo || "");
      }

      return 0;
    });
  }

  const lblContador = document.getElementById("lblContadorObras");
  if (lblContador) {
    lblContador.innerText = `Exibindo ${rankingObrasFiltradas.length} de ${rankingGlobalData.animes.length} obras`;
  }

  const lblOrd = document.getElementById("lblOrdenacaoAtiva");
  if (lblOrd) {
    const nomeColMap = {
      nota_pessoal: "Sua Nota",
      rank_geral: "Ranking",
      titulo: "Obra",
      temporada: "Temporada",
      nota_publica: "Notas Públicas",
      episodios: "Status"
    };
    lblOrd.innerText = `Ordenado por: ${nomeColMap[col] || col} (${ordenacaoAtual.direcao === "desc" ? "Maior para Menor" : "Menor para Maior"})`;
  }

  const corpo = document.getElementById("corpoTabelaRankings");
  const msgVazio = document.getElementById("spreadsheetEmptyMsg");
  if (!corpo) return;
  corpo.innerHTML = "";

  if (rankingObrasFiltradas.length === 0) {
    if (msgVazio) msgVazio.style.display = "block";
    return;
  }
  if (msgVazio) msgVazio.style.display = "none";

  rankingObrasFiltradas.forEach((obra) => {
    const tr = document.createElement("tr");
    tr.className = "spreadsheet-row";

    let rankGeralHtml = `<span style="color: var(--text-muted); opacity: 0.4; font-weight: 700;">-</span>`;
    if (obra.rank_ativo !== null && obra.rank_ativo !== undefined) {
      if (obra.rank_ativo === 1) rankGeralHtml = `<span style="font-size: 15px; font-weight: 900; color: #fbbf24;">🥇 1º</span>`;
      else if (obra.rank_ativo === 2) rankGeralHtml = `<span style="font-size: 14px; font-weight: 800; color: #cbd5e1;">🥈 2º</span>`;
      else if (obra.rank_ativo === 3) rankGeralHtml = `<span style="font-size: 14px; font-weight: 800; color: #d97706;">🥉 3º</span>`;
      else rankGeralHtml = `<span style="font-weight: 700; color: var(--text-muted);">${obra.rank_ativo}º</span>`;
    }

    const capa = urlSegura(obra.cover_url);
    const urlMal = urlSegura(obra.url_mal);
    const urlAniList = urlSegura(obra.url_anilist);
    const urlStreaming = urlSegura(obra.streaming_url);

    const coverImg = capa
      ? `<div style="width: 44px; height: 60px; flex-shrink: 0; position: relative; border-radius: 4px; overflow: hidden; background: rgba(255,255,255,0.06); display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 6px rgba(0,0,0,0.3);">
           <sl-icon name="image" style="color: var(--text-muted); font-size: 18px; position: absolute;"></sl-icon>
           <img src="${capa}" loading="lazy" onerror="if(!this.dataset.step){this.dataset.step='1';if(this.src.includes('/cover/large/')){this.src=this.src.replace('/cover/large/','/cover/medium/');}else if(this.src.includes('/cover/extraLarge/')){this.src=this.src.replace('/cover/extraLarge/','/cover/large/');}else{this.style.display='none';}}else if(this.dataset.step==='1'){this.dataset.step='2';if(this.src.includes('/cover/large/')){this.src=this.src.replace('/cover/large/','/cover/medium/');}else{this.style.display='none';}}else{this.style.display='none';}" style="position: absolute; top: 0; left: 0; width: 100%; height: 100%; object-fit: cover;">
         </div>`
      : `<div style="width: 44px; height: 60px; background: rgba(255,255,255,0.06); border-radius: 4px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;"><sl-icon name="image" style="color: var(--text-muted);"></sl-icon></div>`;

    const formatoBadge = obra.formato ? `<span style="font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px; background: rgba(255,255,255,0.1); color: var(--text-main); text-transform: uppercase;">${escapeHtml(obra.formato)}</span>` : "";
    const estudioHtml = obra.estudio ? `<span style="font-size: 11px; color: var(--text-muted);">${escapeHtml(obra.estudio)}</span>` : "";

    let seasonColor = "#3b82f6";
    const tempNomeLower = (obra.temporada_nome || "").toLowerCase();
    if (tempNomeLower.includes("primavera") || tempNomeLower.includes("spring")) seasonColor = "#10b981";
    else if (tempNomeLower.includes("verão") || tempNomeLower.includes("verao") || tempNomeLower.includes("summer")) seasonColor = "#f59e0b";
    else if (tempNomeLower.includes("outono") || tempNomeLower.includes("fall")) seasonColor = "#ef4444";

    const rankTempBadge = obra.rank_temporada ? `<span style="font-size: 10px; color: var(--text-muted); display: block; margin-top: 3px;">#${obra.rank_temporada} na temp.</span>` : "";

    let notaClass = "score-none";
    let notaTexto = "-";
    if (obra.nota_pessoal !== null && obra.nota_pessoal !== undefined) {
      notaTexto = Number(obra.nota_pessoal).toString();
      if (obra.nota_pessoal >= 9.5) notaClass = "score-perfect";
      else if (obra.nota_pessoal >= 8.5) notaClass = "score-high";
      else if (obra.nota_pessoal >= 7.0) notaClass = "score-good";
      else if (obra.nota_pessoal >= 5.0) notaClass = "score-regular";
      else notaClass = "score-low";
    }

    const malIconSvg = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink: 0;"><path d="M14.921 6.479c-.82 0-3.683 0-4.947 3.156-.662 1.652-.986 4.812.876 7.886l1.934-1.41s-.767-1.095-1.083-3.191h2.897l.022 3.19h2.604V8.835h-2.581v2.043l-2.46-.023s.413-2.408 2.877-2.336h2.454l-.572-2.04ZM0 6.528v9.624h2.348v-5.84l2.031 2.664 2.047-2.652v5.828h2.336V6.528H6.437L4.368 9.474 2.31 6.528Zm18.447.022v9.583h5.022L24 14.09h-3.232V6.55Z"/></svg>`;

    const alIconSvg = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" style="flex-shrink: 0;"><path d="M24 17.53v2.421c0 .71-.391 1.101-1.1 1.101h-5l-.057-.165L11.84 3.736c.106-.502.46-.788 1.053-.788h2.422c.71 0 1.1.391 1.1 1.1v12.38H22.9c.71 0 1.1.392 1.1 1.101zM11.034 2.947l6.337 18.104h-4.918l-1.052-3.131H6.019l-1.077 3.131H0L6.361 2.948h4.673zm-.66 10.96-1.69-5.014-1.541 5.015h3.23z"/></svg>`;

    let malBadge = "";
    if (obra.nota_mal !== null && obra.nota_mal !== undefined) {
      malBadge = `
        <a href="${urlMal || '#'}" ${urlMal ? 'target="_blank"' : ''} style="text-decoration: none; display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 4px; background: #2e51a2; color: #fff; font-size: 11px; font-weight: 700; box-shadow: 0 1px 3px rgba(0,0,0,0.25); transition: opacity 0.15s, transform 0.15s;" title="Ver no MyAnimeList (Nota: ${obra.nota_mal.toFixed(1)})">
          ${malIconSvg}
          <span>${obra.nota_mal.toFixed(1)}</span>
        </a>`;
    } else if (urlMal) {
      malBadge = `
        <a href="${urlMal}" target="_blank" style="text-decoration: none; display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 4px; background: rgba(46,81,162,0.4); color: #cbd5e1; font-size: 11px; font-weight: 700;" title="Ver no MyAnimeList">
          ${malIconSvg}
          <span style="opacity: 0.6;">-</span>
        </a>`;
    } else {
      malBadge = `<span style="font-size: 11px; color: var(--text-muted); opacity: 0.4;">-</span>`;
    }

    let alBadge = "";
    if (obra.nota_anilist !== null && obra.nota_anilist !== undefined) {
      alBadge = `
        <a href="${urlAniList || '#'}" ${urlAniList ? 'target="_blank"' : ''} style="text-decoration: none; display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 4px; background: #02a9ff; color: #fff; font-size: 11px; font-weight: 700; box-shadow: 0 1px 3px rgba(0,0,0,0.25); transition: opacity 0.15s, transform 0.15s;" title="Ver no AniList (Nota: ${obra.nota_anilist.toFixed(1)})">
          ${alIconSvg}
          <span>${obra.nota_anilist.toFixed(1)}</span>
        </a>`;
    } else if (urlAniList) {
      alBadge = `
        <a href="${urlAniList}" target="_blank" style="text-decoration: none; display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px; border-radius: 4px; background: rgba(2,169,255,0.4); color: #cbd5e1; font-size: 11px; font-weight: 700;" title="Ver no AniList">
          ${alIconSvg}
          <span style="opacity: 0.6;">-</span>
        </a>`;
    } else {
      alBadge = `<span style="font-size: 11px; color: var(--text-muted); opacity: 0.4;">-</span>`;
    }

    let generosHtml = "";
    if (Array.isArray(obra.generos) && obra.generos.length > 0) {
      generosHtml = obra.generos.map(g => {
        const rotulo = (typeof NOMES_GENEROS_PT !== "undefined" && NOMES_GENEROS_PT[g]) ? NOMES_GENEROS_PT[g] : g;
        const isActive = generosFiltroAtivos.has(g);
        return `<span class="tag-genre-chip ${isActive ? 'active' : ''}" data-genre="${escapeHtml(g)}" title="Clique para alternar filtro por ${escapeHtml(rotulo)}">${escapeHtml(rotulo)}</span>`;
      }).join("");
    } else {
      generosHtml = `<span style="color: var(--text-muted); font-size: 11px;">-</span>`;
    }

    const epsTexto = obra.episodios ? `${obra.episodios} eps` : "? eps";
    const statusFormatado = formatarStatusAnime(obra.status);

    let streamingHtml = `<span style="font-size: 11px; color: var(--text-muted); opacity: 0.4;">-</span>`;
    if (urlStreaming) {
      const streamCor = corSegura(obra.streaming_cor, "#2563eb");
      const streamNome = obra.streaming_nome || "Streaming";
      const streamBadge = obra.streaming_badge || (obra.streaming_nome ? obra.streaming_nome.substring(0, 2).toUpperCase() : "ST");
      const streamTooltip = obra.streaming_is_manual 
        ? `Assistir no ${streamNome} (Personalizado)` 
        : `Assistir no ${streamNome}`;

      let textColor = "#ffffff";
      if (streamCor.startsWith("#") && streamCor.length >= 7) {
        const r = parseInt(streamCor.slice(1, 3), 16);
        const g = parseInt(streamCor.slice(3, 5), 16);
        const b = parseInt(streamCor.slice(5, 7), 16);
        const yiq = ((r * 299) + (g * 587) + (b * 114)) / 1000;
        if (yiq >= 140) textColor = "#111111";
      }

      streamingHtml = `
        <a href="${urlStreaming}" target="_blank" style="text-decoration: none; display: inline-flex; align-items: center; gap: 5px; padding: 3px 8px; border-radius: 4px; background: ${streamCor}; color: ${textColor}; font-size: 11px; font-weight: 800; letter-spacing: 0.3px; box-shadow: 0 1px 4px rgba(0,0,0,0.3); transition: opacity 0.15s, transform 0.15s;" title="${escapeHtml(streamTooltip)}">
          <sl-icon name="play-circle-fill" style="font-size: 13px;"></sl-icon>
          <span>${escapeHtml(streamBadge)}</span>
        </a>
      `;
    }

    tr.innerHTML = `
      <td class="spreadsheet-cell" style="text-align: center;">${rankGeralHtml}</td>
      <td class="spreadsheet-cell">
        <div style="display: flex; gap: 10px; align-items: center;">
          ${coverImg}
          <div style="min-width: 0;">
            <div style="font-weight: 700; color: var(--text-main); font-size: 13px; line-height: 1.3; margin-bottom: 2px;">${escapeHtml(obra.titulo)}</div>
            ${obra.titulo_english && obra.titulo_english !== obra.titulo ? `<div style="font-size: 11px; color: var(--text-muted); margin-bottom: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(obra.titulo_english)}</div>` : ''}
            <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
              ${formatoBadge}
              ${estudioHtml}
            </div>
          </div>
        </div>
      </td>
      <td class="spreadsheet-cell">
        <span style="display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 4px; background: rgba(255,255,255,0.06); border-left: 3px solid ${seasonColor}; color: var(--text-main);">
          ${escapeHtml(obra.temporada_nome || obra.temporada_id)}
        </span>
        ${rankTempBadge}
      </td>
      <td class="spreadsheet-cell" style="text-align: center;">
        <span class="badge-score-pill ${notaClass}">${notaTexto}</span>
      </td>
      <td class="spreadsheet-cell" style="text-align: center;">
        <div style="display: flex; gap: 5px; justify-content: center; align-items: center; flex-wrap: wrap;">
          ${malBadge}
          ${alBadge}
        </div>
      </td>
      <td class="spreadsheet-cell">${generosHtml}</td>
      <td class="spreadsheet-cell" style="text-align: center;">
        <div style="font-weight: 600; color: var(--text-main); font-size: 12px;">${epsTexto}</div>
        ${statusFormatado ? `<div style="font-size: 11px; color: var(--text-muted); font-weight: 500; margin-top: 2px;">${escapeHtml(statusFormatado)}</div>` : ''}
      </td>
      <td class="spreadsheet-cell" style="text-align: center;">
        ${streamingHtml}
      </td>
    `;

    tr.querySelectorAll(".tag-genre-chip").forEach(chip => {
      chip.addEventListener("click", () => {
        const genero = chip.dataset.genre;
        if (!genero) return;
        if (generosFiltroAtivos.has(genero)) {
          generosFiltroAtivos.delete(genero);
        } else {
          generosFiltroAtivos.add(genero);
        }
        atualizarVisualFiltroGeneros();
        aplicarFiltrosEOrdenacao();
      });
    });

    corpo.appendChild(tr);
  });
}

function configurarEventosPlanilha() {
  document.querySelectorAll("#tabelaRankings th[data-sort]").forEach(th => {
    th.addEventListener("click", () => {
      const col = th.dataset.sort;
      if (ordenacaoAtual.coluna === col) {
        ordenacaoAtual.direcao = ordenacaoAtual.direcao === "asc" ? "desc" : "asc";
      } else {
        ordenacaoAtual.coluna = col;
        ordenacaoAtual.direcao = (col === "titulo" || col === "rank_geral") ? "asc" : "desc";
      }

      document.querySelectorAll("#tabelaRankings th[data-sort] .sort-icon").forEach(span => span.innerText = "");
      const iconSpan = th.querySelector(".sort-icon");
      if (iconSpan) iconSpan.innerText = ordenacaoAtual.direcao === "asc" ? "▲" : "▼";

      aplicarFiltrosEOrdenacao();
    });
  });

  ["filtroTexto", "filtroTemporada", "filtroNota", "filtroStreaming"].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener(el.tagName === "SL-SELECT" ? "sl-change" : "sl-input", () => {
        aplicarFiltrosEOrdenacao();
      });
    }
  });

  const elGenero = document.getElementById("filtroGenero");
  if (elGenero) {
    elGenero.addEventListener("sl-change", () => {
      const val = elGenero.value;
      if (val === "todos") {
        generosFiltroAtivos.clear();
      } else if (val) {
        generosFiltroAtivos.clear();
        generosFiltroAtivos.add(val);
      }
      atualizarVisualFiltroGeneros();
      aplicarFiltrosEOrdenacao();
    });
  }

  const btnLimpar = document.getElementById("btnLimparFiltros");
  if (btnLimpar) {
    btnLimpar.addEventListener("click", () => {
      const fTexto = document.getElementById("filtroTexto");
      const fTemp = document.getElementById("filtroTemporada");
      const fGen = document.getElementById("filtroGenero");
      const fNota = document.getElementById("filtroNota");
      const fStream = document.getElementById("filtroStreaming");
      if (fTexto) fTexto.value = "";
      if (fTemp) fTemp.value = "todas";
      if (fGen) fGen.value = "todos";
      if (fNota) fNota.value = "todas";
      if (fStream) fStream.value = "todos";
      generosFiltroAtivos.clear();
      atualizarVisualFiltroGeneros();
      aplicarFiltrosEOrdenacao();
    });
  }

  const btnManual = document.getElementById("btnCarregarManualId");
  if (btnManual) {
    btnManual.addEventListener("click", () => {
      const val = document.getElementById("inputManualRankingId")?.value?.trim();
      if (val) {
        window.location.hash = `#/rankings?id=${val}`;
        carregarPlanilhaRanking(val);
      }
    });
  }

  const btnTentarNovamente = document.getElementById("btnTentarNovamente");
  if (btnTentarNovamente) {
    btnTentarNovamente.addEventListener("click", () => {
      const idUrl = obterParametroUrl("id") || obterParametroUrl("driveId") || localStorage.getItem('ultimo_ranking_id');
      if (idUrl) carregarPlanilhaRanking(idUrl);
    });
  }
}

