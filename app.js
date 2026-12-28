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

let tokenClient;
let accessToken = null;

const btnLogin = document.getElementById('btnLogin');
const statusBox = document.getElementById('statusBox');
const lblStatus = document.getElementById('lblStatus');
const dataContainer = document.getElementById('dataContainer');
const jsonOutput = document.getElementById('jsonOutput');

// Inicializa a biblioteca do Google Identity
window.onload = async function () {
  await window.I18n.init();
  window.I18n.translatePage();
  inicializarAbasENavegacao();

  const savedToken = localStorage.getItem('googleToken');
  const tokenExp = localStorage.getItem('googleTokenExp');
  
  // Tentar carregar instantaneamente do cache local
  const cachedData = localStorage.getItem('cachedBackupData');
  const cachedTime = localStorage.getItem('cachedBackupTime');
  
  if (cachedData && cachedTime) {
    try {
      const parsedData = JSON.parse(cachedData);
      processarConteudo(parsedData, cachedTime, true);
      
      const badgeSyncStatus = document.getElementById('badgeSyncStatus');
      const syncContainer = document.getElementById('syncStatusContainer');
      badgeSyncStatus.setAttribute('variant', 'warning');
      badgeSyncStatus.innerText = globalThis.I18n.t("webapp_checking_updates") || "Verificando atualizações...";
      syncContainer.style.borderLeftColor = '#ff9800';
      
      window.isCachedLoaded = true;
    } catch (e) {
      console.error("Erro ao ler cache instantâneo:", e);
    }
  }
  
  try {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
      callback: (tokenResponse) => {
        if (tokenResponse && tokenResponse.access_token) {
          accessToken = tokenResponse.access_token;
          
          // Salva o token para não precisar logar a cada F5 (expira em ~1h)
          const expiresIn = tokenResponse.expires_in || 3599;
          localStorage.setItem('googleToken', accessToken);
          localStorage.setItem('googleTokenExp', Date.now() + ((expiresIn - 300) * 1000));
          
          btnLogin.style.display = 'none';
          if (!window.isCachedLoaded) {
            statusBox.style.display = 'block';
            lblStatus.innerText = 'Logado com sucesso. Buscando arquivo de backup no Google Drive...';
          }
          buscarArquivoBackup();
        }
      },
    });
    
    // Se temos um token salvo válido, pula o login manual
    if (savedToken && tokenExp && Date.now() < parseInt(tokenExp)) {
       accessToken = savedToken;
       btnLogin.style.display = 'none';
       if (!window.isCachedLoaded) {
         statusBox.style.display = 'block';
         lblStatus.innerText = 'Sessão restaurada. Buscando arquivo de backup...';
       }
       buscarArquivoBackup();
    }
    
  } catch (err) {
    console.error("Erro ao inicializar GSI", err);
    alert("Erro ao carregar Google Identity Services. Desative adblockers e verifique sua conexão.");
  }
};

btnLogin.addEventListener('click', () => {
  if (tokenClient) {
    tokenClient.requestAccessToken({ prompt: 'consent' });
  } else {
    alert("Cliente OAuth não inicializado.");
  }
});

async function buscarArquivoBackup() {
  try {
    const url = "https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=name='anisched_backup.json'&fields=files(id,name,modifiedTime)";
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`
      }
    });

    if (!response.ok) {
      throw new Error("Erro na requisição da API: " + response.statusText);
    }

    const data = await response.json();
    
    if (data.files && data.files.length > 0) {
      const fileId = data.files[0].id;
      const driveModifiedTime = data.files[0].modifiedTime;
      const driveDate = new Date(driveModifiedTime);
      
      const cachedDataStr = localStorage.getItem('cachedBackupData');
      const cachedTimeStr = localStorage.getItem('cachedBackupTime');
      
      if (cachedDataStr && cachedTimeStr) {
         const cachedDate = new Date(cachedTimeStr);
         if (driveDate.getTime() <= cachedDate.getTime()) {
             if (!window.isCachedLoaded) {
               lblStatus.innerHTML = `Sincronização verificada!<br>Memória local atualizada em: <strong>${driveDate.toLocaleString()}</strong><br>Carregando...`;
             }
             processarConteudo(JSON.parse(cachedDataStr), driveModifiedTime);
             return;
         }
      }
      
      if (!window.isCachedLoaded) {
        lblStatus.innerHTML = `Atualização encontrada!<br>Sincronizando dados de: <strong>${driveDate.toLocaleString()}</strong><br>Baixando dados...`;
      } else {
        // Se já carregou o cache, o usuário não verá o statusBox, então podemos apenas
        // sinalizar via badge que estamos baixando uma novidade
        const badgeSyncStatus = document.getElementById('badgeSyncStatus');
        badgeSyncStatus.innerText = 'Baixando atualização...';
      }
      
      baixarConteudo(fileId, driveModifiedTime);
    } else {
      if (!window.isCachedLoaded) {
        lblStatus.innerText = "Nenhum arquivo 'anisched_backup.json' encontrado no seu Google Drive (pasta oculta appDataFolder). Você já fez o backup pela extensão do PC?";
      }
    }

  } catch (error) {
    console.error(error);
    lblStatus.innerText = "Erro ao buscar arquivo: " + error.message;
  }
}

async function baixarConteudo(fileId, modifiedTime) {
  try {
    const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
    
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${accessToken}`
      }
    });

    if (!response.ok) {
      throw new Error("Erro ao baixar conteúdo do arquivo.");
    }

    const jsonData = await response.json();
    
    // Salvar no Cache
    localStorage.setItem('cachedBackupData', JSON.stringify(jsonData));
    localStorage.setItem('cachedBackupTime', modifiedTime);
    
    processarConteudo(jsonData, modifiedTime);

  } catch (error) {
    console.error(error);
    lblStatus.innerText = "Erro ao ler o conteúdo: " + error.message;
  }
}

function processarConteudo(jsonData, modifiedTime) {
  try {
    statusBox.style.display = 'none';
    
    // Configurar o status de sincronização
    const syncContainer = document.getElementById('syncStatusContainer');
    const lblSyncDate = document.getElementById('lblSyncDate');
    const badgeSyncStatus = document.getElementById('badgeSyncStatus');
    
    syncContainer.style.display = 'block';
    
    const modifiedDate = new Date(modifiedTime);
    lblSyncDate.innerText = modifiedDate.toLocaleString();
    
    // Como a verificação com o Google Drive acabou de acontecer, o dado sempre está atualizado com a nuvem
    badgeSyncStatus.setAttribute('variant', 'success');
    badgeSyncStatus.innerText = globalThis.I18n.t("webapp_synced_cloud") || "Atualizado com a Nuvem";
    syncContainer.style.borderLeftColor = '#4CAF50';
    
    // Aplicar Cores Customizadas
    if (jsonData.configuracoesUser) {
      if (jsonData.configuracoesUser.corAgenda1) {
        document.documentElement.style.setProperty('--cor-agenda-1', jsonData.configuracoesUser.corAgenda1);
        document.documentElement.style.setProperty('--text-agenda-1', getContrastYIQ(jsonData.configuracoesUser.corAgenda1));
      }
      if (jsonData.configuracoesUser.corAgenda2) {
          document.documentElement.style.setProperty('--cor-agenda-2', jsonData.configuracoesUser.corAgenda2);
          document.documentElement.style.setProperty('--text-agenda-2', getContrastYIQ(jsonData.configuracoesUser.corAgenda2));
        }
        if (jsonData.configuracoesUser.corAgendaExtra) {
          document.documentElement.style.setProperty('--cor-agenda-cinza', jsonData.configuracoesUser.corAgendaExtra);
          document.documentElement.style.setProperty('--text-agenda-cinza', getContrastYIQ(jsonData.configuracoesUser.corAgendaExtra));
        }
    }
    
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
    lblStatus.innerText = "Erro ao ler o conteúdo: " + error.message;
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
  const bestStream = obterMelhorStreaming(anime, window.__CONFIG_STREAMING);
  
  let bgColor = "#555555";
  let textColor = "#cccccc";
  let badgeCode = "NL";
  let tooltipSite = "Não Licenciado";
  let isManual = false;
  let clickActionUrl = "";

  if (bestStream) {
    const configBadge = STREAMING_BADGES[bestStream.site] || { code: bestStream.site.substring(0, 2).toUpperCase(), color: "#444444" };
    bgColor = configBadge.color;
    
    if (bestStream.isManual) {
      if (bestStream.badgeCode) configBadge.code = bestStream.badgeCode;
      bgColor = corSegura(bestStream.badgeColor, bgColor);
      isManual = true;
    }
    
    textColor = getContrastYIQ(bgColor);
    badgeCode = configBadge.code;
    tooltipSite = (globalThis.I18n.t("tooltip_watch_on") || "Assistir no {0}").replace("{0}", bestStream.site) + (isManual ? (globalThis.I18n.t("tooltip_manual_stream") || " (Personalizado/Manual)") : "");
    clickActionUrl = urlSegura(bestStream.url);
  }

  let borderStyle = isManual ? `border: 1px dashed ${textColor === '#fff' ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.4)'}; box-sizing: border-box;` : '';
  const hrefAttr = clickActionUrl ? `href="${clickActionUrl}" target="_blank"` : `href="#" onclick="return false;"`;

  return `
    <a ${hrefAttr} title="${escapeHtml(tooltipSite)}" class="badge-agenda" style="display: flex; align-items: stretch; border-radius: 4px; overflow: hidden; height: 24px; box-shadow: 0 1px 3px rgba(0,0,0,0.3); text-decoration: none;">
      <div style="background-color: ${bgColor}; color: ${textColor}; font-size: 12px; font-weight: bold; width: 32px; display: flex; align-items: center; justify-content: center; ${borderStyle}">${escapeHtml(badgeCode)}</div>
    </a>
  `;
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

function prepararSeletorTemporadas(dados) {
  const selectorContainer = document.getElementById('seasonSelectorContainer');
  const btnAbrirGaveta = document.getElementById('btnAbrirGavetaTemporada');
  const gaveta = document.getElementById('gavetaTemporada');
  const drawerContent = document.getElementById('containerBotoesTemporada');
  const container = document.getElementById('scheduleContainer');
  const boardContainer = document.getElementById('boardContainer');
  
  // Configurar botão de fechar
  
  
  if (!dados || !dados.cronogramaSemanal) {
    container.style.display = 'block';
    if(boardContainer) boardContainer.style.display = 'block';
    container.innerHTML = '<p>Nenhum dado de cronograma encontrado no backup.</p>';
    return;
  }
  
  const temporadasDisponiveis = Object.keys(dados.cronogramaSemanal);
  
  if (temporadasDisponiveis.length === 0) {
    container.style.display = 'block';
    if(boardContainer) boardContainer.style.display = 'block';
    container.innerHTML = '<p>Você não agendou nenhum anime em nenhuma temporada ainda.</p>';
    return;
  }
  
  // Ordenar temporadas (mais recentes primeiro)
  temporadasDisponiveis.sort((a, b) => {
    const [seasonA, yearA] = a.split('_');
    const [seasonB, yearB] = b.split('_');
    if (yearA !== yearB) return parseInt(yearB) - parseInt(yearA);
    const ordemMeses = { "winter": 1, "spring": 2, "summer": 3, "fall": 4 };
    return ordemMeses[seasonA.toLowerCase()] - ordemMeses[seasonB.toLowerCase()];
  });
  
  // Decidir a temporada inicial
  let temporadaInicial = dados.temporadaAtiva;
  if (!temporadaInicial || !temporadasDisponiveis.includes(temporadaInicial)) {
    temporadaInicial = temporadasDisponiveis[0];
  }
  
  // Agrupar por ano
  const agrupadoPorAno = {};
  temporadasDisponiveis.forEach(idTemporada => {
    const [season, year] = idTemporada.split('_');
    if (!agrupadoPorAno[year]) agrupadoPorAno[year] = [];
    agrupadoPorAno[year].push({ id: idTemporada, season: capitalizar(season), year });
  });
  
  function renderizarDrawer(tempAtivaId) {
    drawerContent.innerHTML = '';
    Object.keys(agrupadoPorAno).sort((a,b) => parseInt(b) - parseInt(a)).forEach(ano => {
      const anoGroup = document.createElement("div");
      anoGroup.style.marginBottom = "20px";
      
      const anoTitle = document.createElement("div");
      anoTitle.style.fontWeight = "bold";
      anoTitle.style.fontSize = "18px";
      anoTitle.style.color = "var(--text-muted)";
      anoTitle.style.borderBottom = "1px solid #ccc";
      anoTitle.style.paddingBottom = "5px";
      anoTitle.style.marginBottom = "10px";
      anoTitle.innerText = ano;
      anoGroup.appendChild(anoTitle);

      agrupadoPorAno[ano].forEach(temp => {
        const btn = document.createElement("sl-button");
        btn.className = "btn-gaveta-temporada";
        const sLower = temp.season.toLowerCase();
        
        let varianteCor = "primary";
        if (sLower === "spring") varianteCor = "success";
        if (sLower === "summer") varianteCor = "warning";
        if (sLower === "fall") varianteCor = "danger";

        if (temp.id === tempAtivaId) {
          btn.setAttribute("variant", varianteCor);
        } else {
          btn.setAttribute("variant", "neutral");
          btn.setAttribute("outline", "");
        }
        btn.style.marginRight = "8px";
        btn.style.marginBottom = "8px";
        btn.style.width = "45%";
        
        let icone = "";
        let mes = "";
        if(sLower === "spring") { icone = "🌸 "; mes = globalThis.I18n.t("month_apr") || "Abril"; }
        if(sLower === "winter") { icone = "❄️ "; mes = globalThis.I18n.t("month_jan") || "Janeiro"; }
        if(sLower === "summer") { icone = "☀️ "; mes = globalThis.I18n.t("month_jul") || "Julho"; }
        if(sLower === "fall") { icone = "🍂 "; mes = globalThis.I18n.t("month_oct") || "Outubro"; }

        let badgeVariant = varianteCor;
        if (temp.id === tempAtivaId) {
          badgeVariant = "neutral";
        }

        btn.innerHTML = `
          <div style="display: grid; grid-template-columns: 1fr 1fr; width: 100%; align-items: center;">
            <div style="text-align: center; display: flex; justify-content: center; align-items: center;">
              ${icone}${escapeHtml(temp.season)}
            </div>
            <div style="display: flex; justify-content: center; align-items: center;">
              <span slot="suffix">
                <sl-badge variant="${badgeVariant}" style="font-size: 10px; width: 65px; display: flex; justify-content: center; --sl-badge-padding: 0;">${mes}</sl-badge>
              </span>
            </div>
          </div>
        `;
        
        btn.addEventListener("click", () => {
          gaveta.hide();
          renderizarDrawer(temp.id); // Reconstrói o drawer com as cores certas
          
          // Atualiza o botão principal
          const [sA, yA] = temp.id.split('_');
          btnAbrirGaveta.innerHTML = `<sl-icon slot="prefix" name="calendar3"></sl-icon> ${escapeHtml(capitalizar(sA))} ${escapeHtml(yA)} <span slot="suffix" style="display: flex; align-items: center; margin-left: 8px;"><sl-badge variant="neutral" style="font-size: 10px;">${mes}</sl-badge></span>`;
          btnAbrirGaveta.setAttribute("variant", varianteCor);
          
          // Renderiza a tabela
          renderizarCronogramaDaTemporada(temp.id, dados);
        });
        
        anoGroup.appendChild(btn);
      });
      
      drawerContent.appendChild(anoGroup);
    });
  }
  
  // Renderizar a primeira vez a gaveta
  renderizarDrawer(temporadaInicial);
  
  // Atualizar visual do botão principal
  const [sA, yA] = temporadaInicial.split('_');
  const sLowerAtiva = sA.toLowerCase();
  let mesMain = "";
  if(sLowerAtiva === "spring") mesMain = globalThis.I18n.t("month_apr") || "Abril";
  if(sLowerAtiva === "winter") mesMain = globalThis.I18n.t("month_jan") || "Janeiro";
  if(sLowerAtiva === "summer") mesMain = globalThis.I18n.t("month_jul") || "Julho";
  if(sLowerAtiva === "fall") mesMain = globalThis.I18n.t("month_oct") || "Outubro";
  
  btnAbrirGaveta.innerHTML = `<sl-icon slot="prefix" name="calendar3"></sl-icon> ${escapeHtml(capitalizar(sA))} ${escapeHtml(yA)} <span slot="suffix" style="display: flex; align-items: center; margin-left: 8px;"><sl-badge variant="neutral" style="font-size: 10px;">${mesMain}</sl-badge></span>`;
  
  let varCorGeral = "primary";
  if (sLowerAtiva === "spring") varCorGeral = "success";
  if (sLowerAtiva === "summer") varCorGeral = "warning";
  if (sLowerAtiva === "fall") varCorGeral = "danger";
  btnAbrirGaveta.setAttribute("variant", varCorGeral);
  
  if (!btnAbrirGaveta.dataset.listener) {
    btnAbrirGaveta.addEventListener('click', () => gaveta.show());
    btnAbrirGaveta.dataset.listener = "true";
  }
  
  selectorContainer.style.display = 'block';
  if(boardContainer) boardContainer.style.display = 'block';
  
  // Renderizar a primeira vez
  renderizarCronogramaDaTemporada(temporadaInicial, dados);
}

function renderizarCronogramaDaTemporada(temporada, dados) {
  const container = document.getElementById('scheduleContainer');
  container.innerHTML = '';
  container.style.display = 'block';
  const boardContainer = document.getElementById('boardContainer');
  if(boardContainer) boardContainer.style.display = 'block';
  const cronogramaTemporada = dados.cronogramaSemanal[temporada] || {};
  const dicionarioAnimes = dados.mapaDeIds || {};
  
  const DIAS_SEMANA = [
    { id: 'segunda', nome: globalThis.I18n.t('day_mon_full') || 'Segunda-Feira', cor: 'bg-azul' },
    { id: 'terca', nome: globalThis.I18n.t('day_tue_full') || 'Terça-Feira', cor: 'bg-verde' },
    { id: 'quarta', nome: globalThis.I18n.t('day_wed_full') || 'Quarta-Feira', cor: 'bg-azul' },
    { id: 'quinta', nome: globalThis.I18n.t('day_thu_full') || 'Quinta-Feira', cor: 'bg-verde' },
    { id: 'sexta', nome: globalThis.I18n.t('day_fri_full') || 'Sexta-Feira', cor: 'bg-azul' },
    { id: 'sabado', nome: globalThis.I18n.t('day_sat_full') || 'Sábado', cor: 'bg-verde' },
    { id: 'domingo', nome: globalThis.I18n.t('day_sun_full') || 'Domingo', cor: 'bg-azul' },
      { id: 'extra', nome: globalThis.I18n.t('day_ext_full') || 'Sem dia fixo', cor: 'bg-cinza' }
  ];
  
  let animesEncontrados = false;
  
  const arrayRanking = Array.isArray(dados.rankingPorTemporada?.[temporada]) ? dados.rankingPorTemporada[temporada] : [];
  const notasPessoais = dados.notasPessoais || {};

  DIAS_SEMANA.forEach(dia => {
    const listaAnimes = cronogramaTemporada[dia.id];
    if (!listaAnimes || listaAnimes.length === 0) return; // Oculta dias sem animes
    
    animesEncontrados = true;
    
    const linha = document.createElement("div");
    linha.className = "linha-dia";
      if (dia.id === "extra") {
        linha.style.marginTop = "24px";
        linha.style.backgroundColor = "var(--cor-agenda-cinza, #313338)";
        linha.style.borderTop = "1px solid rgba(0,0,0,0.4)";
      }

    const celulaDia = document.createElement("div");
    celulaDia.className = `celula-dia ${dia.cor}`;
    celulaDia.innerText = dia.nome;
    linha.appendChild(celulaDia);

    const containerSlots = document.createElement("div");
    containerSlots.className = `container-slots ${dia.cor}`;
    
    listaAnimes.forEach(animeObj => {
      const detalhesExtra = (animeObj.id_anilist && dicionarioAnimes[`ani_${animeObj.id_anilist}`]) ? dicionarioAnimes[`ani_${animeObj.id_anilist}`] : {};
      const anime = { ...animeObj, ...detalhesExtra };
      const titulo = anime.titulo || anime.titulo_romaji || anime.titulo_english || "Sem Título";
      
      let colorStyle = "inherit";
      let isToggled = "false";
      let aId = String(anime.id_anilist || anime.id_mal || 0);
      try {
        const destacados = JSON.parse(localStorage.getItem("animesDestacados") || "[]");
        if (destacados.includes(aId) || destacados.includes(Number(aId))) {
           colorStyle = "#8a0303";
           isToggled = "true";
        }
      } catch(e) {}
      
      const slot = document.createElement("div");
      
      // Lado Esquerdo: Badge de Horário/Dia + Título
      let horaHtml = "";
      if (anime.dia_transmissao || anime.hora_estreia) {
        let textoBadge = anime.dia_transmissao ? (ABREV_DIAS[anime.dia_transmissao] || anime.dia_transmissao) : anime.hora_estreia;
        
        // Se está no mesmo dia, exibe a hora. Caso contrário, exibe o dia em que ele vai ao ar oficialmente (ex: SEG)
        if (dia.id === anime.dia_transmissao && anime.hora_estreia) {
          textoBadge = anime.hora_estreia;
        }
        
        const idDestaque = idSeguro(aId);
        horaHtml = `
          <span class="badge-agenda badge-agenda-wrapper" style="display: inline-flex; margin-right: 8px;">
            <sl-badge class="badge-dia" variant="neutral" style="cursor:pointer;" onclick="window.toggleAnimeColor(this, '${idDestaque}')">${escapeHtml(textoBadge)}</sl-badge>
          </span>
        `;
      }
      
      let esquerdoHtml = `
        <div style="display: flex; align-items: center; flex: 1; min-width: 0;">
          ${horaHtml}
          <span data-toggled="${isToggled}" style="font-weight: bold; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: ${colorStyle};" title="${escapeHtml(titulo)}">
            ${escapeHtml(titulo)}
          </span>
        </div>
      `;
      
      // Lado Direito: Links MAL/AniList + Badge Streaming
      let botoesHtml = "";
      let estiloAtalho = "display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 4px; background-color: rgba(0,0,0,0.15); box-sizing: border-box;";
      
      if (idSeguro(anime.id_mal)) {
        botoesHtml += `
          <a href="https://myanimelist.net/anime/${anime.id_mal}" target="_blank" title="${(globalThis.I18n.t('tooltip_open_with') || 'Abrir {0}').replace('{0}', 'MAL')}" class="badge-agenda" style="${estiloAtalho}">
            <img src="https://myanimelist.net/favicon.ico" width="14" height="14" style="display:block; border-radius:2px;">
          </a>
        `;
      }
      if (idSeguro(anime.id_anilist)) {
        botoesHtml += `
          <a href="https://anilist.co/anime/${anime.id_anilist}" target="_blank" title="${(globalThis.I18n.t('tooltip_open_with') || 'Abrir {0}').replace('{0}', 'AniList')}" class="badge-agenda" style="${estiloAtalho}">
            <img src="https://anilist.co/img/icons/favicon-32x32.png" width="14" height="14" style="display:block; border-radius:2px;">
          </a>
        `;
      }
      if (botoesHtml !== "") {
         botoesHtml = `<div style="display: inline-flex; align-items: center; gap: 6px; margin-right: 4px; flex-shrink: 0;">${botoesHtml}</div>`;
      }
      
      let badgeHtml = criarElementoBadgeStreamingHtml(anime);
      
      let direitoHtml = `<div style="display: flex; align-items: center; gap: 8px;">${botoesHtml}${badgeHtml}</div>`;
      
      const idChave = anime.id_anilist ? `ani_${anime.id_anilist}` : `mal_${anime.id_mal}`;
      const indexRank = Array.isArray(arrayRanking) ? arrayRanking.indexOf(idChave) : -1;
      const rankNum = indexRank >= 0 ? indexRank + 1 : "-";
      const notaScore = notasPessoais[idChave] || "--";
      
      slot.className = "slot-anime";
      
      slot.innerHTML = esquerdoHtml + direitoHtml;
      
      // Impede que o clique nos links (MAL/AniChart/Streaming) gire o card
      setTimeout(() => {
        const links = slot.querySelectorAll('a');
        links.forEach(a => {
          a.addEventListener('click', (e) => {
            e.stopPropagation();
          });
        });
      }, 0);
      
      containerSlots.appendChild(slot);
    });
    
    linha.appendChild(containerSlots);
    container.appendChild(linha);
  });
  
  if (!animesEncontrados) {
    container.innerHTML = '<p>Você não agendou nenhum anime para esta temporada.</p>';
  }
  
  if (typeof renderizarRankingDaTemporada === 'function') {
    renderizarRankingDaTemporada(temporada, dados);
  }
  
  if (typeof renderizarListaEstreias === 'function') {
    renderizarListaEstreias(temporada, dados);
  }
}

function renderizarRankingDaTemporada(temporada, dados) {
  const rankingContainer = document.getElementById('rankingContainer');
  if (!rankingContainer) return;
  rankingContainer.innerHTML = '';
  
  const arrayRanking = Array.isArray(dados.rankingPorTemporada?.[temporada]) ? dados.rankingPorTemporada[temporada] : [];
  const notasPessoais = dados.notasPessoais || {};
  
  // Reconstruir o dicionário de animes a partir do cronograma para ter acesso ao título e notas
  const dicionarioAnimes = {};
  if (dados.cronogramaSemanal && dados.cronogramaSemanal[temporada]) {
    Object.values(dados.cronogramaSemanal[temporada]).forEach(listaDia => {
      if (Array.isArray(listaDia)) {
        listaDia.forEach(anime => {
          const idChave = anime.id_anilist ? `ani_${anime.id_anilist}` : `mal_${anime.id_mal}`;
          dicionarioAnimes[idChave] = anime;
        });
      }
    });
  }
  
  if (arrayRanking.length === 0) {
    rankingContainer.innerHTML = '<p style="text-align: center; color: #888; font-style: italic; margin-top: 20px;">Nenhum ranking definido para esta temporada.</p>';
    return;
  }
  
  const arrayRankingOriginal = [...arrayRanking];
  arrayRanking.sort((idA, idB) => {
    const notaA = notasPessoais[idA] !== undefined && notasPessoais[idA] !== "" ? parseFloat(notasPessoais[idA]) : -1;
    const notaB = notasPessoais[idB] !== undefined && notasPessoais[idB] !== "" ? parseFloat(notasPessoais[idB]) : -1;
    
    if (notaA !== notaB) {
      return notaB - notaA; // Maior nota fica no topo
    }
    return arrayRankingOriginal.indexOf(idA) - arrayRankingOriginal.indexOf(idB);
  });
  
  arrayRanking.forEach((idChave, index) => {
    const anime = dicionarioAnimes[idChave];
    if (!anime) return;
    
    const rankNum = index + 1;
    const notaSua = notasPessoais[idChave] || '--';
    
    const rankSlot = document.createElement("div");
    rankSlot.style.display = "flex";
    rankSlot.style.alignItems = "center";
    rankSlot.style.justifyContent = "space-between";
    rankSlot.style.padding = "10px 14px";
    rankSlot.style.border = "1px solid rgba(255, 255, 255, 0.05)";
    rankSlot.style.borderRadius = "6px";
    
    let rankBg = "rgba(0, 0, 0, 0.25)";
    if (notaSua !== '--') {
      const notaNum = parseFloat(notaSua);
      if (notaNum >= 9) rankBg = "linear-gradient(90deg, rgba(0, 50, 0, 0.7) 0%, rgba(0, 0, 0, 0.25) 100%)";
      else if (notaNum >= 8) rankBg = "linear-gradient(90deg, rgba(30, 70, 30, 0.7) 0%, rgba(0, 0, 0, 0.25) 100%)";
      else if (notaNum >= 7) rankBg = "linear-gradient(90deg, rgba(80, 70, 0, 0.7) 0%, rgba(0, 0, 0, 0.25) 100%)";
      else if (notaNum >= 6) rankBg = "linear-gradient(90deg, rgba(90, 45, 0, 0.7) 0%, rgba(0, 0, 0, 0.25) 100%)";
      else rankBg = "linear-gradient(90deg, rgba(70, 0, 0, 0.7) 0%, rgba(0, 0, 0, 0.25) 100%)";
    }
    rankSlot.style.background = rankBg;
    
    let iconCor = "#888";
    if (rankNum === 1) iconCor = "#ffd700";
    else if (rankNum === 2) iconCor = "#c0c0c0";
    else if (rankNum === 3) iconCor = "#cd7f32";
    
    const notaAL = anime.score_anilist ? anime.score_anilist + "%" : "N/A";
    const notaMAL = anime.score_mal ? Number(anime.score_mal).toFixed(2) : "N/A";
    
    const estiloBadgeBase = "display: inline-flex; align-items: center; justify-content: center; padding: 2px 5px; border-radius: 4px; font-size: 11px; font-weight: bold; gap: 4px; min-width: 42px; font-variant-numeric: tabular-nums;";
    
    const badgeMAL = `
      <a href="${idSeguro(anime.id_mal) ? 'https://myanimelist.net/anime/' + anime.id_mal : '#'}" target="_blank" style="${estiloBadgeBase} background-color: #2e51a2; color: #fff; border: 1px solid #1c336b; text-decoration: none; cursor: pointer;" title="${(globalThis.I18n.t('tooltip_open_with') || 'Abrir {0}').replace('{0}', 'MyAnimeList')}">
        <img src="https://myanimelist.net/favicon.ico" width="12" height="12" style="border-radius: 2px;">
        ${notaMAL}
      </a>
    `;
    
    const badgeAL = `
      <a href="${idSeguro(anime.id_anilist) ? 'https://anilist.co/anime/' + anime.id_anilist : '#'}" target="_blank" style="${estiloBadgeBase} background-color: #1a1a24; color: #fff; border: 1px solid #333; text-decoration: none; cursor: pointer;" title="${(globalThis.I18n.t('tooltip_open_with') || 'Abrir {0}').replace('{0}', 'AniList')}">
        <img src="https://anilist.co/img/icons/favicon-32x32.png" width="12" height="12" style="border-radius: 2px;">
        ${escapeHtml(notaAL)}
      </a>
    `;
    
    const badgeNota = `
      <div style="${estiloBadgeBase} background-color: rgba(255, 193, 7, 0.15); color: #ffc107; border: 1px solid rgba(255,193,7,0.3); min-width: 35px;" title="Sua Nota">
        <sl-icon name="star-fill"></sl-icon> ${escapeHtml(notaSua)}
      </div>
    `;
    
    rankSlot.innerHTML = `
      <div style="display: flex; align-items: center; gap: 12px; min-width: 0; flex: 1; padding-right: 10px;">
        <span style="font-weight: 900; font-size: 18px; min-width: 28px; text-align: center; color: ${iconCor};">#${rankNum}</span>
        <span style="font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: #e8e8e8;" title="${escapeHtml(anime.titulo)}">${escapeHtml(anime.titulo)}</span>
      </div>
      <div style="display: flex; align-items: center; gap: 6px;">
        <div class="ranking-external-scores" style="display: flex; gap: 6px;">
          ${badgeMAL}
          ${badgeAL}
        </div>
        ${badgeNota}
      </div>
    `;
    
    rankingContainer.appendChild(rankSlot);
  });
}


// Lógica para o botão de ocultar notas no mobile
document.addEventListener('DOMContentLoaded', () => {
  const btnToggleScores = document.getElementById('btnToggleRankingScoresMobile');
  if (btnToggleScores) {
    let scoresHidden = false;
    btnToggleScores.addEventListener('click', () => {
      scoresHidden = !scoresHidden;
      btnToggleScores.name = scoresHidden ? 'eye-slash' : 'eye';
      btnToggleScores.style.color = scoresHidden ? '#555' : '#a4b1cd';
      
      const rankingContainer = document.getElementById('rankingContainer');
      if (rankingContainer) {
        if (scoresHidden) {
          rankingContainer.classList.add('hide-external');
        } else {
          rankingContainer.classList.remove('hide-external');
        }
      }
    });
  }
});

window.toggleAnimeColor = function(el, animeId) {
  let destacados = [];
  try {
    destacados = JSON.parse(localStorage.getItem("animesDestacados") || "[]");
  } catch(e) {}
  
  const spanTitulo = el.parentElement.nextElementSibling;
  
  if (spanTitulo.dataset.toggled === 'true') {
    spanTitulo.style.color = 'inherit';
    spanTitulo.dataset.toggled = 'false';
    destacados = destacados.filter(id => id !== animeId);
  } else {
    spanTitulo.style.color = '#8a0303';
    spanTitulo.dataset.toggled = 'true';
    if (!destacados.includes(animeId)) destacados.push(animeId);
  }
  
  localStorage.setItem("animesDestacados", JSON.stringify(destacados));
};

function renderizarListaEstreias(temporada, dados) {
  const container = document.getElementById('premiereContainer');
  if (!container) return;
  container.innerHTML = '';
  
  if (!dados.cronogramaSemanal || !dados.cronogramaSemanal[temporada]) return;
  
  const todosAnimes = [];
  Object.values(dados.cronogramaSemanal[temporada]).forEach(listaDia => {
    if (Array.isArray(listaDia)) {
      listaDia.forEach(anime => {
        if (anime.data_estreia && !anime.isManual) {
          todosAnimes.push(anime);
        }
      });
    }
  });
  
  if (todosAnimes.length === 0) return;
  
  // Sort
  todosAnimes.sort((a, b) => {
    const parseDate = (dateStr) => {
      if (!dateStr) return 0;
      const parts = dateStr.split('/');
      if (parts.length === 3) {
        return new Date(parts[2], parts[1] - 1, parts[0]).getTime();
      }
      return 0;
    };
    const tA = parseDate(a.data_estreia);
    const tB = parseDate(b.data_estreia);
    if (tA !== tB) return tA - tB;
    
    // Sort by time if date is the same
    const parseTime = (timeStr) => {
      if (!timeStr) return 0;
      const parts = timeStr.split(':');
      if (parts.length >= 2) return parseInt(parts[0]) * 60 + parseInt(parts[1]);
      return 0;
    };
    return parseTime(a.hora_estreia) - parseTime(b.hora_estreia);
  });
  
  const tituloSecao = document.createElement('h2');
  tituloSecao.innerText = "🗓️ " + (globalThis.I18n.t("webapp_premiere") || "Próximas Estreias");
  tituloSecao.style.textAlign = 'center';
  tituloSecao.style.marginTop = '25px';
  tituloSecao.style.marginBottom = '20px';
  tituloSecao.style.fontSize = '22px';
  tituloSecao.style.fontWeight = 'bold';
  tituloSecao.style.color = 'var(--sl-color-neutral-900)';
  container.appendChild(tituloSecao);
  
  const lista = document.createElement('div');
  lista.style.display = 'grid';
  lista.style.gridTemplateColumns = 'repeat(auto-fill, minmax(280px, 1fr))';
  lista.style.gap = '15px';
  
  // Group by date
  const agrupados = {};
  todosAnimes.forEach(anime => {
    const dataText = anime.data_estreia.substring(0, 5);
    if (!agrupados[dataText]) agrupados[dataText] = [];
    agrupados[dataText].push(anime);
  });
  
  const today = new Date();
  const todayStr = String(today.getDate()).padStart(2, '0') + '/' + String(today.getMonth() + 1).padStart(2, '0');
  
  Object.keys(agrupados).forEach(data => {
    const groupDiv = document.createElement('div');
    groupDiv.style.display = 'flex';
    groupDiv.style.flexDirection = 'column';
    groupDiv.style.borderRadius = '10px';
    groupDiv.style.overflow = 'hidden';
    groupDiv.style.boxShadow = '0 4px 6px rgba(0, 0, 0, 0.1)';
    groupDiv.style.border = '1px solid rgba(255,255,255,0.05)';
    groupDiv.style.backgroundColor = 'rgba(0,0,0,0.2)';
    
    const header = document.createElement('div');
    if (data === todayStr) {
      header.style.backgroundColor = '#e53e3e'; // Different color for today
      header.style.color = '#fff';
      header.innerHTML = `<sl-icon name="calendar-date"></sl-icon> ${(globalThis.I18n.t("webapp_today") || "{0} (Hoje)").replace("{0}", escapeHtml(data))}`;
    } else {
      header.style.backgroundColor = 'var(--cor-agenda-1, #4c6ef5)';
      header.style.color = 'var(--text-agenda-1, #fff)';
      header.innerHTML = `<sl-icon name="calendar-event"></sl-icon> ${escapeHtml(data)}`;
    }
    header.style.padding = '10px 15px';
    header.style.fontWeight = 'bold';
    header.style.fontSize = '16px';
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.gap = '8px';
    groupDiv.appendChild(header);
    
    const itemsContainer = document.createElement('div');
    itemsContainer.style.padding = '10px';
    itemsContainer.style.display = 'flex';
    itemsContainer.style.flexDirection = 'column';
    itemsContainer.style.gap = '8px';
    
    agrupados[data].forEach(anime => {
      const horaText = anime.hora_estreia ? `${anime.hora_estreia}` : '--:--';
      const nome = anime.titulo || anime.titulo_romaji || anime.titulo_english || "Sem Título";
      
      let colorStyle = "inherit";
      let isToggled = "false";
      let aId = String(anime.id_anilist || anime.id_mal || 0);
      try {
        const destacados = JSON.parse(localStorage.getItem("estreiasDestacadas") || "[]");
        if (destacados.includes(aId) || destacados.includes(Number(aId))) {
           colorStyle = "#8a0303";
           isToggled = "true";
        }
      } catch(e) {}
      
      const item = document.createElement('div');
      item.style.display = 'flex';
      item.style.alignItems = 'center';
      item.style.gap = '10px';
      item.style.padding = '8px 12px';
      item.style.backgroundColor = 'var(--sl-color-neutral-0)';
      item.style.borderRadius = '6px';
      item.style.transition = 'transform 0.2s ease, box-shadow 0.2s ease';
      item.style.cursor = 'default';
      
      item.onmouseenter = () => {
        item.style.transform = 'translateY(-2px)';
        item.style.boxShadow = '0 4px 8px rgba(0,0,0,0.15)';
      };
      item.onmouseleave = () => {
        item.style.transform = 'none';
        item.style.boxShadow = 'none';
      };
      
      item.innerHTML = `
        <span style="font-weight: bold; color: var(--cor-agenda-1, #4c6ef5); min-width: 45px; font-size: 14px; cursor: pointer;" onclick="window.togglePremiereColor(this, '${idSeguro(aId)}')">${escapeHtml(horaText)}</span>
        <span data-toggled="${isToggled}" style="flex: 1; font-weight: 600; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: ${colorStyle};" title="${escapeHtml(nome)}">
          ${escapeHtml(nome)}
        </span>
      `;
      itemsContainer.appendChild(item);
    });
    
    groupDiv.appendChild(itemsContainer);
    lista.appendChild(groupDiv);
  });
  
  container.appendChild(lista);
}

window.togglePremiereColor = function(el, animeId) {
  let destacados = [];
  try {
    destacados = JSON.parse(localStorage.getItem("estreiasDestacadas") || "[]");
  } catch(e) {}
  
  const spanTitulo = el.nextElementSibling;
  
  if (spanTitulo.dataset.toggled === 'true') {
    spanTitulo.style.color = 'inherit';
    spanTitulo.dataset.toggled = 'false';
    destacados = destacados.filter(id => id !== animeId);
  } else {
    spanTitulo.style.color = '#8a0303';
    spanTitulo.dataset.toggled = 'true';
    if (!destacados.includes(animeId)) destacados.push(animeId);
  }
  
  localStorage.setItem("estreiasDestacadas", JSON.stringify(destacados));
};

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
  const tabAgenda = document.getElementById("tabBtnAgenda");
  const tabRankings = document.getElementById("tabBtnRankings");
  const viewAgenda = document.getElementById("viewAgenda");
  const viewRankings = document.getElementById("viewRankings");

  if (abaId === "rankings") {
    if (tabAgenda) tabAgenda.variant = "default";
    if (tabRankings) tabRankings.variant = "primary";
    if (viewAgenda) viewAgenda.style.display = "none";
    if (viewRankings) viewRankings.style.display = "block";

    const idUrl = obterParametroUrl("id") || obterParametroUrl("driveId");
    if (idUrl) {
      carregarPlanilhaRanking(idUrl);
    } else if (!rankingGlobalData) {
      const ultimoId = localStorage.getItem('ultimo_ranking_id');
      if (ultimoId) {
        carregarPlanilhaRanking(ultimoId);
      } else {
        const promptEl = document.getElementById("spreadsheetInputPrompt");
        const loadingEl = document.getElementById("spreadsheetLoading");
        const contentEl = document.getElementById("spreadsheetContent");
        if (promptEl) promptEl.style.display = "block";
        if (loadingEl) loadingEl.style.display = "none";
        if (contentEl) contentEl.style.display = "none";
      }
    }
  } else {
    if (tabAgenda) tabAgenda.variant = "primary";
    if (tabRankings) tabRankings.variant = "default";
    if (viewAgenda) viewAgenda.style.display = "block";
    if (viewRankings) viewRankings.style.display = "none";
  }
}

function inicializarAbasENavegacao() {
  const tabAgenda = document.getElementById("tabBtnAgenda");
  const tabRankings = document.getElementById("tabBtnRankings");

  if (tabAgenda) {
    tabAgenda.addEventListener("click", () => {
      alternarAba("agenda");
      window.location.hash = "#/agenda";
    });
  }

  if (tabRankings) {
    tabRankings.addEventListener("click", () => {
      alternarAba("rankings");
      const idUrl = obterParametroUrl("id") || obterParametroUrl("driveId") || localStorage.getItem('ultimo_ranking_id') || "";
      window.location.hash = idUrl ? `#/rankings?id=${idUrl}` : `#/rankings`;
    });
  }

  const idUrl = obterParametroUrl("id") || obterParametroUrl("driveId");
  const hash = window.location.hash || "";
  if (idUrl || hash.startsWith("#/rankings")) {
    alternarAba("rankings");
  }

  window.addEventListener("hashchange", () => {
    const h = window.location.hash || "";
    if (h.startsWith("#/rankings")) {
      alternarAba("rankings");
    } else if (h.startsWith("#/agenda")) {
      alternarAba("agenda");
    }
  });

  configurarEventosPlanilha();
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

