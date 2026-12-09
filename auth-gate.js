/* ============================================================================
   RotaFácil — auth-gate.js — v1
   Login + teste grátis de 7 dias + trava de assinatura (Mercado Pago)
   ----------------------------------------------------------------------------
   INSTALAÇÃO (o passo a passo está no arquivo .md):
   1) Crie este arquivo no repositório como auth-gate.js (na raiz, ao lado do index.html).
   2) No index.html, cole UMA linha logo depois da tag <body>:
        <script src="auth-gate.js"></script>
   3) Faça o commit. O GitHub Pages publica sozinho em ~1 minuto.
   NÃO coloque aqui nenhuma chave secreta (service_role, token do Mercado Pago).
   A chave abaixo é a chave PÚBLICA do Supabase (sb_publishable_), feita para
   ficar no código do app — igual à página de teste de assinatura.
   ============================================================================ */
(function () {
  'use strict';

  /* ================= CONFIGURAÇÃO — edite aqui se precisar ================= */
  var SUPABASE_URL = 'https://dmftxcffsgimsaqxcnaf.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_-JtYBT9WfHAW-El7dMJ4dQ_eC7wYWkG'; // chave PÚBLICA
  var TRIAL_DIAS = 7;
  var PRECO_TEXTO = 'R$ 19,90/mês';
  var SESSAO_KEY = 'rotafacil_sessao_v1';
  var ACESSO_KEY = 'rotafacil_acesso_v1';
  var PRIMEIRO_ACESSO_KEY = 'rotafacil_primeiro_acesso_v1';
  var CACHE_MS = 24 * 60 * 60 * 1000; // a decisão "assinante" vale 24h (para usar offline)
  var ADMIN_IDS = ['afe4c74a-b141-4003-b6b4-f30add8d838d']; // OPCIONAL: seu user_id (Supabase > Authentication > Users) para liberar o seu acesso sem pagar. Ex.: ['00000000-0000-0000-0000-000000000000']
  /* ========================================================================== */

  var session = null;
  var estadoAtual = 'carregando';
  var root = null;

  function $(id) { return document.getElementById(id); }
  function iso(d) { return d.toISOString(); }
  function fmtData(s) { try { return new Date(s).toLocaleDateString('pt-BR'); } catch (e) { return s; } }

  /* ---------------- visual do gate (estilos + estrutura) ---------------- */
  var CSS = [
    '#gate-root{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#17283b}',
    'body.gate-bloqueado>header,body.gate-bloqueado>main{display:none!important}',
    '#gate-root .gate-tela{min-height:100vh;display:flex;align-items:flex-start;justify-content:center;padding:24px 16px;background:#f3f6fa}',
    '#gate-root .gate-card{background:#fff;border-radius:18px;box-shadow:0 3px 16px rgba(20,44,67,.09);max-width:470px;width:100%;padding:24px 20px;margin-top:6vh}',
    '#gate-root h2{margin:0 0 8px;font-size:21px}',
    '#gate-root p{line-height:1.5;color:#536679;margin:8px 0}',
    '#gate-root label{display:block;margin:14px 0 5px;font-weight:650;font-size:14px}',
    '#gate-root input{display:block;width:100%;padding:12px;border:1px solid #c8d4df;border-radius:10px;font:inherit;box-sizing:border-box}',
    '#gate-root .gate-btn{border:0;border-radius:11px;padding:13px 15px;background:#0874d1;color:#fff;font:inherit;font-weight:700;cursor:pointer;margin-top:14px;width:100%}',
    '#gate-root .gate-btn:disabled{opacity:.55}',
    '#gate-root .gate-btn-sec{background:#e9f2fc;color:#07558d}',
    '#gate-root .gate-btn-laranja{background:#ff9f43;color:#242b39}',
    '#gate-root .gate-link{background:none;border:0;color:#07558d;font:inherit;cursor:pointer;padding:8px 0;text-decoration:underline}',
    '#gate-root .gate-erro{color:#ad2323;font-size:14px;white-space:pre-wrap}',
    '#gate-root .gate-ok{color:#176b46;font-size:14px;white-space:pre-wrap}',
    '#gate-root .gate-hint{font-size:12px;color:#68798a}',
    '#gate-root .gate-topo{background:#102b45;color:#fff;padding:14px 16px;text-align:center}',
    '#gate-root .gate-topo b{font-size:18px}',
    '#gate-banner{background:#102b45;color:#fff;font-size:14px;padding:10px 12px;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap}',
    '#gate-banner button{border:0;border-radius:9px;padding:8px 12px;font:inherit;font-weight:700;cursor:pointer;background:#ff9f43;color:#242b39}',
    '#gate-banner button.gate-sair{background:transparent;color:#c7d8e9;text-decoration:underline;padding:8px 4px}',
    '#gate-banner .gate-aviso-off{color:#ffd9a0}'
  ].join('\n');

  function injetarBase() {
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    root = document.createElement('div');
    root.id = 'gate-root';
    document.body.appendChild(root);
    document.body.classList.add('gate-bloqueado');
  }
  function bloquear() { document.body.classList.add('gate-bloqueado'); }
  function liberar() { document.body.classList.remove('gate-bloqueado'); }

  /* ---------------- sessão (salva no aparelho) ---------------- */
  function salvarSessao(s) { try { localStorage.setItem(SESSAO_KEY, JSON.stringify(s)); } catch (e) {} }
  function carregarSessao() { try { var s = JSON.parse(localStorage.getItem(SESSAO_KEY) || 'null'); return (s && s.access_token) ? s : null; } catch (e) { return null; } }
  function limparSessao() { try { localStorage.removeItem(SESSAO_KEY); localStorage.removeItem(ACESSO_KEY); } catch (e) {} }

  /* ---------------- chamadas ao Supabase (mesmo padrão da página de teste) ---------------- */
  async function lerResposta(r) {
    var t = await r.text();
    var d;
    try { d = JSON.parse(t); } catch (e) { d = { mensagem: t }; }
    if (!r.ok) {
      var m = (d && (d.erro || d.message || d.msg)) || ('HTTP ' + r.status);
      throw new Error(m + ' (HTTP ' + r.status + ')');
    }
    return d;
  }
  function authHeaders(extra) {
    var h = { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' };
    if (session && session.access_token) h.Authorization = 'Bearer ' + session.access_token;
    if (extra) for (var k in extra) h[k] = extra[k];
    return h;
  }
  async function refresh() {
    if (!session) throw new Error('Entre na conta.');
    if (Date.now() < session.expires_at * 1000 - 60000) return; // ainda válida
    var d;
    try {
      d = await lerResposta(await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=refresh_token', {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: session.refresh_token })
      }));
    } catch (e) {
      if (e && e.name === 'TypeError') return; // sem internet: continua com a sessão atual
      throw e;
    }
    session = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + d.expires_in, user: d.user || session.user };
    salvarSessao(session);
  }
  async function entrar(email, senha) {
    var d = await lerResposta(await fetch(SUPABASE_URL + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: senha })
    }));
    session = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + d.expires_in, user: d.user };
    salvarSessao(session);
    return session;
  }
  async function cadastrar(email, senha) {
    var d = await lerResposta(await fetch(SUPABASE_URL + '/auth/v1/signup', {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: senha, redirect_to: location.origin + location.pathname })
    }));
    if (d.access_token) { // confirmação de e-mail desativada: já entra direto
      session = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Math.floor(Date.now() / 1000) + d.expires_in, user: d.user };
      salvarSessao(session);
      return { logado: true };
    }
    return { logado: false }; // precisa confirmar o e-mail antes de entrar
  }
  async function pedirNovaSenha(email) {
    await lerResposta(await fetch(SUPABASE_URL + '/auth/v1/recover', {
      method: 'POST',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, redirect_to: location.origin + location.pathname })
    }));
  }
  async function definirNovaSenha(token, senha) {
    await lerResposta(await fetch(SUPABASE_URL + '/auth/v1/user', {
      method: 'PUT',
      headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ password: senha })
    }));
  }
  async function buscarUsuario(token) {
    return await lerResposta(await fetch(SUPABASE_URL + '/auth/v1/user', {
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + token }
    }));
  }

  /* ---------------- verificação de assinatura ---------------- */
  async function consultarAssinaturaOnline() {
    await refresh();
    var q = '/rest/v1/rf_subscriptions?select=status,current_period_end'
      + '&user_id=eq.' + encodeURIComponent(session.user.id)
      + '&status=in.(authorized,canceled_paid)'
      + '&current_period_end=gt.' + encodeURIComponent(iso(new Date()))
      + '&limit=1';
    var rows = await lerResposta(await fetch(SUPABASE_URL + q, { headers: authHeaders() }));
    var ativa = Array.isArray(rows) && rows.length > 0;
    var ate = ativa ? rows[0].current_period_end : null;
    try { localStorage.setItem(ACESSO_KEY, JSON.stringify({ assinante: ativa, ate: ate, verificadoEm: Date.now() })); } catch (e) {}
    return { assinante: ativa, ate: ate };
  }
  function lerCacheAcesso() {
    try {
      var c = JSON.parse(localStorage.getItem(ACESSO_KEY) || 'null');
      if (c && (Date.now() - c.verificadoEm) < CACHE_MS) return c;
    } catch (e) {}
    return null;
  }
  async function verificarAssinatura() {
    if (ADMIN_IDS.indexOf(session.user.id) !== -1) return { tipo: 'admin', ate: null };
    try {
      var r = await consultarAssinaturaOnline();
      if (r.assinante) return { tipo: 'assinante', ate: r.ate };
      return null;
    } catch (e) {
      var c = lerCacheAcesso();
      if (c && c.assinante) return { tipo: 'assinante', ate: c.ate, offline: true };
      return { erroRede: true }; // não deu para verificar; decide pelo trial (calculado no aparelho)
    }
  }

  /* ---------------- trial: 7 dias, registrado em rf_trials ----------------
     Colunas CONFIRMADAS (print do Table Editor, 09/12/2026):
     user_id (uuid), started_at, ends_at.
     Outras colunas à direita de ends_at: A CONFIRMAR.
     Se a leitura/escrita em rf_trials for negada (RLS) ou estiver sem
     internet, o trial é calculado pela data de criação da conta. */
  async function consultarTrialOnline() {
    await refresh();
    var rows = await lerResposta(await fetch(SUPABASE_URL
      + '/rest/v1/rf_trials?select=started_at,ends_at'
      + '&user_id=eq.' + encodeURIComponent(session.user.id)
      + '&order=started_at.desc&limit=1', { headers: authHeaders() }));
    if (Array.isArray(rows) && rows.length > 0) return rows[0];
    return null;
  }
  async function criarTrialOnline() {
    await refresh();
    var inicio = new Date();
    var fim = new Date(inicio.getTime() + TRIAL_DIAS * 24 * 60 * 60 * 1000);
    var rows = await lerResposta(await fetch(SUPABASE_URL + '/rest/v1/rf_trials', {
      method: 'POST',
      headers: authHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify({ user_id: session.user.id, started_at: inicio.toISOString(), ends_at: fim.toISOString() })
    }));
    if (Array.isArray(rows) && rows.length > 0) return rows[0];
    return { started_at: inicio.toISOString(), ends_at: fim.toISOString() };
  }
  function fimTrialConta(user) {
    var base = user.created_at ? new Date(user.created_at).getTime() : NaN;
    if (!base) { // conta antiga sem created_at: usa o primeiro acesso visto neste aparelho
      var salvo = 0;
      try { salvo = Number(localStorage.getItem(PRIMEIRO_ACESSO_KEY) || '0'); } catch (e) {}
      if (!salvo) { salvo = Date.now(); try { localStorage.setItem(PRIMEIRO_ACESSO_KEY, String(salvo)); } catch (e) {} }
      base = salvo;
    }
    return new Date(base + TRIAL_DIAS * 24 * 60 * 60 * 1000);
  }
  function diasRestantes(fim) { return Math.ceil((fim.getTime() - Date.now()) / (24 * 60 * 60 * 1000)); }
  async function resolverTrial() {
    try {
      var t = await consultarTrialOnline();
      if (!t) t = await criarTrialOnline();
      if (t && t.ends_at) return { fim: new Date(t.ends_at), origem: 'rf_trials' };
    } catch (e) { /* sem permissão em rf_trials ou sem internet: usa a data do cadastro */ }
    return { fim: fimTrialConta(session.user), origem: 'conta' };
  }

  async function decidirAcesso() {
    var a = await verificarAssinatura();
    if (a && a.tipo) return a;
    var t = await resolverTrial();
    var dias = diasRestantes(t.fim);
    var avisoRede = !!(a && a.erroRede);
    if (dias > 0) return { tipo: 'trial', dias: dias, fim: t.fim, avisoRede: avisoRede, origemTrial: t.origem };
    return { tipo: 'bloqueado', fim: t.fim, avisoRede: avisoRede, origemTrial: t.origem };
  }

  /* ---------------- chamar a função do Mercado Pago ---------------- */
  async function criarAssinatura() {
    await refresh();
    return await lerResposta(await fetch(SUPABASE_URL + '/functions/v1/rotafacil-criar-assinatura', {
      method: 'POST',
      headers: authHeaders(),
      body: '{}'
    }));
  }

  /* ---------------- telas ---------------- */
  function tela(html) {
    root.innerHTML = '<div class="gate-topo"><b>\uD83D\uDCE6 RotaF\u00E1cil</b><div>Organize suas entregas</div></div><div class="gate-tela"><div class="gate-card">' + html + '</div></div>';
  }
  function mostrarMsg(txt, ehErro) {
    var m = $('gate-msg');
    if (m) { m.textContent = txt; m.className = ehErro ? 'gate-erro' : 'gate-ok'; }
  }
  function mostrarLogin(msg, ehErro) {
    estadoAtual = 'login';
    bloquear();
    tela(
      '<h2>Entrar no RotaF\u00E1cil</h2>'
      + '<p>Entre com sua conta para usar o app. O teste gr\u00E1tis dura 7 dias; depois, a assinatura \u00E9 de ' + PRECO_TEXTO + '.</p>'
      + '<label for="gate-email">E-mail</label><input id="gate-email" type="email" autocomplete="email">'
      + '<label for="gate-senha">Senha</label><input id="gate-senha" type="password" autocomplete="current-password" minlength="6">'
      + '<button class="gate-btn" id="gate-entrar">Entrar</button>'
      + '<button class="gate-link" id="gate-criar">N\u00E3o tenho conta \u2014 criar conta gr\u00E1tis</button><br>'
      + '<button class="gate-link" id="gate-esqueci">Esqueci minha senha</button>'
      + '<p id="gate-msg" class="' + (ehErro ? 'gate-erro' : 'gate-ok') + '">' + (msg || '') + '</p>'
      + '<p class="gate-hint">Seus pacotes continuam salvos neste aparelho.</p>'
    );
    $('gate-entrar').onclick = aoEntrar;
    $('gate-criar').onclick = aoCriarConta;
    $('gate-esqueci').onclick = aoEsqueciSenha;
  }
  function lerEmailSenha() {
    var email = $('gate-email').value.trim();
    var senha = $('gate-senha').value;
    if (!email || senha.length < 6) { mostrarMsg('Informe um e-mail v\u00E1lido e uma senha com pelo menos 6 caracteres.', true); return null; }
    return { email: email, senha: senha };
  }
  async function aoEntrar() {
    var c = lerEmailSenha(); if (!c) return;
    var b = $('gate-entrar'); b.disabled = true; mostrarMsg('Entrando...', false);
    try { await entrar(c.email, c.senha); await aposLogin(); }
    catch (e) { mostrarMsg('N\u00E3o foi poss\u00EDvel entrar: ' + e.message, true); b.disabled = false; }
  }
  async function aoCriarConta() {
    var c = lerEmailSenha(); if (!c) return;
    var b = $('gate-criar'); b.disabled = true; mostrarMsg('Criando conta...', false);
    try {
      var r = await cadastrar(c.email, c.senha);
      if (r.logado) { await aposLogin(); }
      else mostrarMsg('Conta criada! Confira seu e-mail para confirmar o cadastro e depois volte aqui para entrar.', false);
    } catch (e) { mostrarMsg('N\u00E3o foi poss\u00EDvel criar a conta: ' + e.message, true); }
    b.disabled = false;
  }
  async function aoEsqueciSenha() {
    var email = $('gate-email').value.trim();
    if (!email) { mostrarMsg('Digite seu e-mail no campo acima e toque em "Esqueci minha senha".', true); return; }
    mostrarMsg('Enviando e-mail...', false);
    try { await pedirNovaSenha(email); mostrarMsg('Se o e-mail estiver cadastrado, voc\u00EA receber\u00E1 as instru\u00E7\u00F5es para criar uma nova senha.', false); }
    catch (e) { mostrarMsg('N\u00E3o foi poss\u00EDvel enviar: ' + e.message, true); }
  }
  function mostrarNovaSenha(token) {
    estadoAtual = 'recovery';
    bloquear();
    tela('<h2>Definir nova senha</h2><p>Digite a nova senha da sua conta.</p>'
      + '<label for="gate-senha">Nova senha</label><input id="gate-senha" type="password" minlength="6" autocomplete="new-password">'
      + '<button class="gate-btn" id="gate-salvar-senha">Salvar nova senha</button><p id="gate-msg"></p>');
    $('gate-salvar-senha').onclick = async function () {
      var senha = $('gate-senha').value;
      if (senha.length < 6) { mostrarMsg('A senha precisa de pelo menos 6 caracteres.', true); return; }
      try {
        await definirNovaSenha(token, senha);
        history.replaceState(null, '', location.pathname + location.search);
        mostrarLogin('Senha alterada! Entre com a nova senha.', false);
      } catch (e) { mostrarMsg('N\u00E3o foi poss\u00EDvel alterar: ' + e.message, true); }
    };
  }
  function mostrarBanner(html) {
    liberar();
    root.innerHTML = '<div id="gate-banner">' + html + '</div>';
  }
  function mostrarAppTrial(d) {
    estadoAtual = 'trial';
    var aviso = d.avisoRede ? ' <span class="gate-aviso-off">(sem internet \u2014 verifica\u00E7\u00E3o adiada)</span>' : '';
    mostrarBanner('\uD83C\uDF81 <span>Teste gr\u00E1tis: ' + (d.dias === 1 ? '\u00FAltimo dia' : 'faltam ' + d.dias + ' dias') + ' \u2014 termina em ' + fmtData(d.fim) + aviso + '</span>'
      + '<button id="gate-assinar-banner">Assinar ' + PRECO_TEXTO + '</button>'
      + '<button class="gate-sair" id="gate-sair">Sair</button>');
    $('gate-assinar-banner').onclick = aoAssinar;
    $('gate-sair').onclick = sair;
  }
  function mostrarAppAssinante(d) {
    estadoAtual = 'assinante';
    var txt = d.tipo === 'admin' ? '\u2713 Acesso liberado' : '\u2713 Assinatura ativa' + (d.ate ? ' at\u00E9 ' + fmtData(d.ate) : '');
    if (d.offline) txt += ' <span class="gate-aviso-off">(sem internet \u2014 \u00FAltima verifica\u00E7\u00E3o)</span>';
    mostrarBanner('<span>' + txt + '</span><button class="gate-sair" id="gate-sair">Sair</button>');
    $('gate-sair').onclick = sair;
  }
  function mostrarPaywall(d) {
    estadoAtual = 'paywall';
    bloquear();
    var ativo = d.fim && new Date(d.fim).getTime() > Date.now();
    var titulo = ativo ? 'Assine o RotaF\u00E1cil' : 'Seu teste gr\u00E1tis terminou';
    var texto = ativo
      ? 'Seu teste gr\u00E1tis termina em ' + fmtData(d.fim) + '. Assine agora por <b>' + PRECO_TEXTO + '</b> e continue usando sem interrup\u00E7\u00E3o. Cancele quando quiser.'
      : 'Voc\u00EA usou os 7 dias gr\u00E1tis (terminou em ' + fmtData(d.fim) + '). Para continuar usando o RotaF\u00E1cil, assine por <b>' + PRECO_TEXTO + '</b>. Cancele quando quiser.';
    tela(
      '<h2>' + titulo + '</h2>'
      + '<p>' + texto + '</p>'
      + '<button class="gate-btn gate-btn-laranja" id="gate-assinar">Assinar ' + PRECO_TEXTO + '</button>'
      + '<button class="gate-btn gate-btn-sec" id="gate-japaguei">J\u00E1 paguei \u2014 verificar novamente</button>'
      + '<button class="gate-link" id="gate-sair">Sair da conta</button>'
      + '<p id="gate-msg"></p>'
      + '<p class="gate-hint">Ap\u00F3s o pagamento, pode levar alguns minutos para liberar. Seus pacotes salvos neste aparelho n\u00E3o s\u00E3o apagados.</p>'
    );
    $('gate-assinar').onclick = aoAssinar;
    $('gate-japaguei').onclick = async function () { mostrarMsg('Verificando...', false); await aposLogin(); };
    $('gate-sair').onclick = sair;
  }
  async function aoAssinar() {
    if (estadoAtual !== 'paywall') {
      var t = await resolverTrial();
      mostrarPaywall({ fim: t.fim });
    }
    var btn = $('gate-assinar');
    if (btn) btn.disabled = true;
    try {
      var d = await criarAssinatura();
      if (d.pagamento_url) {
        window.open(d.pagamento_url, '_blank', 'noopener,noreferrer');
        mostrarMsg('Link de pagamento aberto em outra aba. Ap\u00F3s pagar, volte aqui e toque em "J\u00E1 paguei \u2014 verificar novamente".', false);
        var m = $('gate-msg');
        if (m) {
          m.appendChild(document.createElement('br'));
          var a = document.createElement('a');
          a.href = d.pagamento_url; a.target = '_blank'; a.rel = 'noopener noreferrer';
          a.textContent = 'Abrir link de pagamento';
          m.appendChild(a);
        }
      } else {
        mostrarMsg('Assinatura criada, mas sem link de pagamento. Tente novamente.', true);
      }
    } catch (e) {
      if (String(e.message).indexOf('409') !== -1) { mostrarMsg('Voc\u00EA j\u00E1 tem acesso pago v\u00E1lido. Verificando...', false); await aposLogin(); return; }
      mostrarMsg('N\u00E3o foi poss\u00EDvel gerar o link: ' + e.message, true);
    }
    if (btn) btn.disabled = false;
  }
  function sair() { limparSessao(); session = null; location.reload(); }

  /* ---------------- depois do login: decide o acesso ---------------- */
  async function aposLogin() {
    estadoAtual = 'verificando';
    tela('<h2>Verificando acesso...</h2><p>S\u00F3 um instante.</p>');
    var d;
    try { d = await decidirAcesso(); }
    catch (e) { limparSessao(); session = null; mostrarLogin('Sua sess\u00E3o expirou. Entre novamente.', true); return; }
    if (d.tipo === 'assinante' || d.tipo === 'admin') { mostrarAppAssinante(d); return; }
    if (d.tipo === 'trial') { mostrarAppTrial(d); return; }
    mostrarPaywall(d);
  }

  /* ---------------- links vindos por e-mail (confirmar cadastro / trocar senha) ---------------- */
  function lerHash() {
    var h = {};
    (location.hash || '').replace(/^#/, '').split('&').forEach(function (p) {
      var kv = p.split('=');
      if (kv[0]) h[kv[0]] = decodeURIComponent(kv[1] || '');
    });
    return h;
  }

  /* ---------------- início ---------------- */
  async function iniciar() {
    injetarBase();
    var h = lerHash();
    if (h.access_token && h.type === 'recovery') { mostrarNovaSenha(h.access_token); return; }
    if (h.access_token) {
      try {
        var u = await buscarUsuario(h.access_token);
        session = { access_token: h.access_token, refresh_token: h.refresh_token || '', expires_at: Math.floor(Date.now() / 1000) + (Number(h.expires_in) || 3600), user: u };
        salvarSessao(session);
        history.replaceState(null, '', location.pathname + location.search);
        await aposLogin();
      } catch (e) { mostrarLogin('N\u00E3o foi poss\u00EDvel confirmar. Entre com e-mail e senha.', true); }
      return;
    }
    session = carregarSessao();
    if (!session) { mostrarLogin('', false); return; }
    try { await refresh(); }
    catch (e) { session = null; limparSessao(); mostrarLogin('Sua sess\u00E3o expirou. Entre novamente.', true); return; }
    await aposLogin();
  }

  // Quando voltar da aba do pagamento, verifica de novo se estava bloqueado.
  window.addEventListener('focus', function () { if (estadoAtual === 'paywall' && session) aposLogin(); });

  iniciar();
})();
