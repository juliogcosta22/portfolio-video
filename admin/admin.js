// =====================================================================
// PAINEL /admin — edita data.json (vídeos, thumbs e categorias) e as
// imagens direto no repositório do GitHub.
//
// Quem pode editar: só quem tem um token do GitHub com escrita no repo
// (SITE.admin.repo em config.js). Sem token não há o que fazer aqui:
// o site é estático e lê o data.json publicado.
//
// Publicar = 1 commit com o data.json + imagens novas. O site atualiza
// quando o deploy (Vercel / GitHub Pages) terminar.
// =====================================================================
(() => {
  const CFG = (window.SITE && window.SITE.admin) || {};
  const REPO = CFG.repo || "";
  const BRANCH = CFG.branch || "main";
  const API = "https://api.github.com";
  const DATA_PATH = "data.json";
  const TOKEN_KEY = "portfolio-admin-token";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t = "") => String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const ICON = {
    up: '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M12 5v14M6 13l6 6 6-6"/></svg>',
    edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg>',
    del: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>',
  };

  const SEC = {
    video: { list: "videos", label: "vídeo", novo: "Novo vídeo", imgKey: "capa", imgDir: "assets/videos" },
    thumb: { list: "thumbs", label: "thumb", novo: "Nova thumb", imgKey: "imagem", imgDir: "assets/thumbs" },
  };
  const DEFAULTS = {
    video: { titulo: "", canal: "", categoria: "", formato: "horizontal", youtube: "", capa: "", duracao: "", cor: "#3d5afe", resumo: "", visivel: true },
    thumb: { titulo: "", canal: "", categoria: "", imagem: "", texto: "", cor: "#ff5a1f", visivel: true },
  };

  // ---------- Token ----------
  // "Lembrar" guarda no localStorage; senão só nesta aba (sessionStorage).
  const tokenStore = {
    get: () => { try { return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY); } catch { return null; } },
    set: (v, remember) => { try { (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, v); } catch {} },
    clear: () => { try { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); } catch {} },
  };
  let token = null;

  const gh = async (path, opts = {}) => {
    const r = await fetch(API + path, {
      ...opts,
      cache: "no-store",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", ...(opts.body ? { "Content-Type": "application/json" } : {}) },
    });
    if (!r.ok) {
      const e = new Error((await r.json().catch(() => ({}))).message || `HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return r.json();
  };
  const repoPath = p => `/repos/${REPO}${p}`;
  const b64ToText = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\s/g, "")), c => c.charCodeAt(0)));

  // ---------- Estado ----------
  let data = null;      // o que está sendo editado
  let saved = "";       // data.json publicado (serializado), pra saber se há mudança
  let base = null;      // { head, dataSha } do commit que foi carregado / publicado
  let busy = "";
  let tab = "video";
  const catFilter = { video: "todas", thumb: "todas" };
  const uploads = new Map();  // caminho -> base64, sobe no próximo "Publicar"
  const previews = new Map(); // caminho -> blob URL, pra ver a imagem antes do deploy

  // Uma linha por item: diffs legíveis no GitHub.
  const serialize = d => `{\n${["categorias", "videos", "thumbs"].map(k => {
    const arr = d[k] || [];
    return `  "${k}": ${arr.length ? `[\n${arr.map(o => `    ${JSON.stringify(o)}`).join(",\n")}\n  ]` : "[]"}`;
  }).join(",\n")}\n}\n`;
  const dirty = () => !!data && serialize(data) !== saved;

  const catsOf = secao => data.categorias.filter(c => c.secao === secao);
  const catOf = id => id ? data.categorias.find(c => c.id === id) : undefined;
  const offReason = it => it.visivel === false ? "Oculto" : catOf(it.categoria)?.visivel === false ? "Categoria fora do site" : "";
  const slug = s => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const newCatId = name => `${slug(name) || "categoria"}-${Math.random().toString(36).slice(2, 6)}`;
  const swap = (arr, a, b) => { [arr[a], arr[b]] = [arr[b], arr[a]]; };
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

  // Imagem do repo: tenta a do site (../caminho); se ainda não foi publicada no deploy, cai pro GitHub.
  const imgTag = path => `<img src="${esc(previews.get(path) || `../${path}`)}" data-path="${esc(path)}" alt="">`;
  document.addEventListener("error", e => {
    const img = e.target;
    if (img.tagName !== "IMG" || !img.dataset.path || img.dataset.fallback) return;
    img.dataset.fallback = "1";
    img.src = `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${img.dataset.path.split("/").map(encodeURIComponent).join("/")}`;
  }, true);

  // ---------- Avisos ----------
  let toastTimer;
  const toast = (msg, isError = false, link) => {
    const el = $("#toast");
    el.textContent = msg;
    if (link) { const a = document.createElement("a"); a.href = link.href; a.target = "_blank"; a.rel = "noopener"; a.textContent = link.label; el.append(" ", a); }
    el.classList.toggle("is-error", isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, isError ? 9000 : 6000);
  };
  const errMsg = e =>
    e.conflict ? e.message
    : e.status === 401 ? "O token expirou ou foi revogado. Saia e entre com um token novo."
    : e.status === 403 ? "O token não tem permissão de escrita. Confira se Contents está em Read and write."
    : e.status === 404 ? `Não achei o repositório ${REPO} (branch ${BRANCH}). Confira o token e o config.js.`
    : e.status === 409 || e.status === 422 ? "O repositório mudou durante a publicação. Tente publicar de novo."
    : `Não deu certo: ${e.message}`;

  const updateStatus = () => {
    const d = dirty(), st = $("#status");
    st.hidden = false;
    st.className = `adm-bar__status mono${busy ? " is-busy" : d ? " is-dirty" : ""}`;
    st.textContent = busy || (d ? "Alterações não publicadas" : "Tudo publicado");
    $("#publish").disabled = !d || !!busy;
    $("#discard").disabled = !d || !!busy;
  };
  const setBusy = text => { busy = text; updateStatus(); };

  // ---------- Listas de vídeos e thumbs ----------
  const switchHtml = (on, act, label) => `<label class="switch" title="${esc(label)}"><input type="checkbox" data-act="${act}" ${on ? "checked" : ""} aria-label="${esc(label)}"><span class="switch__track"></span><span class="switch__label">${on ? "No site" : "Fora do site"}</span></label>`;

  const mediaHtml = (secao, it) => {
    if (secao === "thumb") return it.imagem ? imgTag(it.imagem) : `<span class="ph" style="--c:${esc(it.cor || "#ff5a1f")}"><span class="ph__text">${esc(it.texto || it.titulo)}</span></span>`;
    if (it.capa) return imgTag(it.capa);
    if (it.youtube) return `<img src="https://i.ytimg.com/vi/${esc(it.youtube)}/mqdefault.jpg" alt="">`;
    return `<span class="ph ph--video" style="--c:${esc(it.cor || "#3d5afe")}"><span class="play">${ICON.play}</span></span>`;
  };

  const rowHtml = (secao, it, i, n, total) => {
    const off = offReason(it), cat = catOf(it.categoria);
    const meta = [it.canal, cat ? cat.nome : "Sem categoria", secao === "video" && (it.formato === "vertical" ? "Vertical" : "Horizontal"), it.duracao, it.ctr && `CTR ${it.ctr}`].filter(Boolean);
    const tags = [
      it.destaque && '<span class="tag tag--accent">Destaque</span>',
      secao === "video" && !it.youtube && '<span class="tag">Sem link</span>',
      off && `<span class="tag tag--off">${esc(off)}</span>`,
    ].filter(Boolean).join(" ");
    return `
      <li class="row${off ? " is-off" : ""}" data-i="${i}">
        <span class="row__media">${mediaHtml(secao, it)}</span>
        <span class="row__main">
          <span class="row__title">${esc(it.titulo || "Sem título")}</span>
          <span class="row__meta">${meta.map(esc).join('<span class="sep">·</span>')} ${tags}</span>
        </span>
        ${switchHtml(it.visivel !== false, "toggle", "Mostrar no site")}
        <span class="row__tools">
          <button class="icon-btn" type="button" data-act="up" aria-label="Subir" ${n === 0 ? "disabled" : ""}>${ICON.up}</button>
          <button class="icon-btn" type="button" data-act="down" aria-label="Descer" ${n === total - 1 ? "disabled" : ""}>${ICON.down}</button>
          <button class="icon-btn" type="button" data-act="edit" aria-label="Editar">${ICON.edit}</button>
          <button class="icon-btn icon-btn--danger" type="button" data-act="del" aria-label="Apagar">${ICON.del}</button>
        </span>
      </li>`;
  };

  const listHtml = secao => {
    const S = SEC[secao], list = data[S.list], cats = catsOf(secao);
    const semCat = list.some(it => !catOf(it.categoria));
    let f = catFilter[secao];
    if ((f !== "todas" && f !== "none" && !catOf(f)) || (f === "none" && !semCat)) f = catFilter[secao] = "todas";
    const shown = list.map((it, i) => [it, i]).filter(([it]) => f === "todas" || (f === "none" ? !catOf(it.categoria) : it.categoria === f));
    const chips = [["todas", "Todas"], ...cats.map(c => [c.id, c.nome || "Sem nome"]), ...(semCat ? [["none", "Sem categoria"]] : [])];
    const noSite = list.filter(it => !offReason(it)).length;
    return `
      <div class="panel__head">
        <div class="filters" role="group" aria-label="Filtrar por categoria">${chips.map(([id, label]) => `<button class="chip${id === f ? " is-active" : ""}" type="button" data-act="filter" data-id="${esc(id)}" aria-pressed="${id === f}">${esc(label)}</button>`).join("")}</div>
        <button class="btn btn--sm btn--accent" type="button" data-act="new">+ ${S.novo}</button>
      </div>
      <p class="panel__note">${noSite} de ${list.length} no site. A ordem daqui é a ordem do site.</p>
      ${shown.length ? `<ol class="rows">${shown.map(([it, i], n) => rowHtml(secao, it, i, n, shown.length)).join("")}</ol>` : `<div class="empty">Nada aqui ainda.</div>`}`;
  };

  // ---------- Categorias ----------
  const catsHtml = () => `
    <p class="panel__note">Desligue uma categoria pra tirar do site todos os trabalhos dela de uma vez; eles continuam salvos aqui. As categorias ligadas viram os filtros do site, nesta ordem.</p>
    <div class="cat-cols">${["video", "thumb"].map(secao => {
      const cats = catsOf(secao), list = data[SEC[secao].list];
      return `
        <section class="cat-col" data-secao="${secao}">
          <div class="panel__head"><h3>${secao === "video" ? "Vídeos" : "Thumbs"}</h3><button class="btn btn--sm" type="button" data-act="new-cat">+ Nova categoria</button></div>
          ${cats.length ? `<ol class="rows">${cats.map((c, n) => `
            <li class="row row--cat${c.visivel === false ? " is-off" : ""}" data-id="${esc(c.id)}">
              ${switchHtml(c.visivel !== false, "cat-toggle", "Categoria no site")}
              <span class="row__names">
                <input type="text" value="${esc(c.nome)}" data-act="cat-name" data-k="nome" aria-label="Nome" placeholder="Nome">
                <input type="text" value="${esc(c.nome_en || "")}" data-act="cat-name" data-k="nome_en" aria-label="Nome em inglês" placeholder="Em inglês (opcional)">
              </span>
              <span class="row__count mono">${plural(list.filter(it => it.categoria === c.id).length, "trabalho", "trabalhos")}</span>
              <span class="row__tools">
                <button class="icon-btn" type="button" data-act="cat-up" aria-label="Subir" ${n === 0 ? "disabled" : ""}>${ICON.up}</button>
                <button class="icon-btn" type="button" data-act="cat-down" aria-label="Descer" ${n === cats.length - 1 ? "disabled" : ""}>${ICON.down}</button>
                <button class="icon-btn icon-btn--danger" type="button" data-act="cat-del" aria-label="Apagar categoria">${ICON.del}</button>
              </span>
            </li>`).join("")}</ol>` : `<div class="empty">Nenhuma categoria.</div>`}
        </section>`;
    }).join("")}</div>`;

  // ---------- Render ----------
  const render = () => {
    $$(".tab").forEach(b => { const on = b.dataset.tab === tab; b.classList.toggle("is-active", on); b.setAttribute("aria-selected", on); });
    $('[data-count="video"]').textContent = data.videos.length;
    $('[data-count="thumb"]').textContent = data.thumbs.length;
    $('[data-count="cats"]').textContent = data.categorias.length;
    $("#panel").innerHTML = tab === "cats" ? catsHtml() : listHtml(tab);
    updateStatus();
  };
  // Re-renderiza e devolve o foco pro controle equivalente (teclado não se perde).
  const changed = focusSel => {
    render();
    if (focusSel) $(focusSel)?.focus();
  };

  $$(".tab").forEach(b => b.addEventListener("click", () => { tab = b.dataset.tab; render(); }));

  $("#panel").addEventListener("click", e => {
    const b = e.target.closest("button[data-act]");
    if (!b) return;
    const act = b.dataset.act, li = b.closest("li");

    if (tab !== "cats") {
      const S = SEC[tab], list = data[S.list], i = li ? +li.dataset.i : -1;
      if (act === "filter") { catFilter[tab] = b.dataset.id; return render(); }
      if (act === "new") return openItem(tab, -1);
      if (act === "edit") return openItem(tab, i);
      if (act === "up" || act === "down") {
        // Troca com o vizinho visível na lista (respeita o filtro de categoria).
        const other = act === "up" ? li.previousElementSibling : li.nextElementSibling;
        if (!other) return;
        const j = +other.dataset.i;
        swap(list, i, j);
        return changed(`[data-i="${j}"] [data-act="${act}"]:not(:disabled)`);
      }
      if (act === "del") {
        if (!confirm(`Apagar "${list[i].titulo || "sem título"}"? Ele sai do site quando você publicar.`)) return;
        list.splice(i, 1);
        return changed();
      }
      return;
    }

    if (act === "new-cat") {
      const secao = b.closest("[data-secao]").dataset.secao;
      const c = { id: newCatId("nova"), secao, nome: "Nova categoria", visivel: true };
      data.categorias.push(c);
      changed();
      $(`[data-id="${c.id}"] input[data-k="nome"]`)?.select();
      return;
    }
    const idx = data.categorias.findIndex(c => c.id === li?.dataset.id);
    if (idx < 0) return;
    const c = data.categorias[idx];
    if (act === "cat-up" || act === "cat-down") {
      const other = act === "cat-up" ? li.previousElementSibling : li.nextElementSibling;
      if (!other) return;
      swap(data.categorias, idx, data.categorias.findIndex(x => x.id === other.dataset.id));
      return changed(`[data-id="${c.id}"] [data-act="${act}"]:not(:disabled)`);
    }
    if (act === "cat-del") {
      const list = data[SEC[c.secao].list];
      const n = list.filter(it => it.categoria === c.id).length;
      const what = n === 1 ? "O trabalho dela fica" : `Os ${n} trabalhos dela ficam`;
      const tail = !n ? "" : c.visivel === false
        ? ` ${what} sem categoria e ${n === 1 ? "volta" : "voltam"} a aparecer no site (desligue ${n === 1 ? "ele" : "eles"} antes, se não quiser).`
        : ` ${what} sem categoria e ${n === 1 ? "continua" : "continuam"} no site, no filtro "Todos".`;
      if (!confirm(`Apagar a categoria "${c.nome}"?${tail}`)) return;
      data.categorias.splice(idx, 1);
      list.forEach(it => { if (it.categoria === c.id) it.categoria = ""; });
      return changed();
    }
  });

  $("#panel").addEventListener("change", e => {
    const el = e.target, li = el.closest("li");
    if (el.dataset.act === "toggle") {
      const i = +li.dataset.i;
      data[SEC[tab].list][i].visivel = el.checked;
      changed(`[data-i="${i}"] [data-act="toggle"]`);
    } else if (el.dataset.act === "cat-toggle") {
      catOf(li.dataset.id).visivel = el.checked;
      changed(`[data-id="${li.dataset.id}"] [data-act="cat-toggle"]`);
    }
  });

  // Nome da categoria: salva enquanto digita, sem re-render (não perde o cursor).
  $("#panel").addEventListener("input", e => {
    const el = e.target;
    if (el.dataset.act !== "cat-name") return;
    const c = catOf(el.closest("li").dataset.id);
    if (el.dataset.k === "nome_en" && !el.value.trim()) delete c.nome_en;
    else c[el.dataset.k] = el.value.trim();
    updateStatus();
  });

  // ---------- Editar um trabalho ----------
  const FIELDS = {
    video: [
      { pair: [{ k: "titulo", label: "Título" }, { k: "titulo_en", label: "Título", en: true }] },
      { pair: [{ k: "canal", label: "Canal / cliente" }, { k: "categoria", label: "Categoria", type: "cat" }] },
      { pair: [{ k: "youtube", label: "Link do YouTube", placeholder: "https://youtu.be/…", hint: "Vídeo ou Short. O painel guarda só o ID." }, { k: "formato", label: "Formato", type: "select", opts: [["horizontal", "Horizontal (16:9)"], ["vertical", "Vertical (9:16)"]] }] },
      { pair: [{ k: "duracao", label: "Duração", placeholder: "12:10" }, { k: "cor", label: "Cor do card sem capa", type: "color" }] },
      { pair: [{ k: "resumo", label: "Resumo", type: "textarea" }, { k: "resumo_en", label: "Resumo", type: "textarea", en: true }] },
      { k: "capa", label: "Capa própria (opcional)", type: "image", hint: "Sem capa, o site usa a capa do YouTube." },
      { k: "visivel", label: "Mostrar no site", type: "check" },
    ],
    thumb: [
      { pair: [{ k: "titulo", label: "Título do vídeo" }, { k: "titulo_en", label: "Título do vídeo", en: true }] },
      { pair: [{ k: "canal", label: "Canal / cliente" }, { k: "categoria", label: "Categoria", type: "cat" }] },
      { k: "imagem", label: "Imagem da thumb", type: "image", hint: "JPG, PNG ou WebP. O painel reduz pra até 1280 px de largura antes de subir." },
      { pair: [{ k: "texto", label: "Texto do card sem imagem", hint: "Só aparece enquanto não houver imagem." }, { k: "texto_en", label: "Texto do card sem imagem", en: true }] },
      { pair: [{ k: "ctr", label: "CTR (opcional)", placeholder: "12,4%" }, { k: "cor", label: "Cor do card sem imagem", type: "color" }] },
      { k: "destaque", label: "Destaque (card grande na grade)", type: "check" },
      { k: "visivel", label: "Mostrar no site", type: "check" },
    ],
  };

  const fieldHtml = (f, it, secao) => {
    const v = it[f.k] ?? "";
    const label = `<span>${esc(f.label)}${f.en ? '<span class="field__en">EN</span>' : ""}</span>`;
    const hint = f.hint ? `<p class="field__hint">${esc(f.hint)}</p>` : "";
    const opts = list => list.map(([val, l]) => `<option value="${esc(val)}"${val === v ? " selected" : ""}>${esc(l)}</option>`).join("");
    switch (f.type) {
      case "textarea": return `<label class="field">${label}<textarea name="${f.k}" rows="3">${esc(v)}</textarea>${hint}</label>`;
      case "select": return `<label class="field">${label}<select name="${f.k}">${opts(f.opts)}</select>${hint}</label>`;
      case "cat": return `<label class="field">${label}<select name="${f.k}">${opts([["", "Sem categoria"], ...catsOf(secao).map(c => [c.id, c.nome + (c.visivel === false ? " (fora do site)" : "")])])}</select>${hint}</label>`;
      case "color": return `<label class="field">${label}<input type="color" name="${f.k}" value="${esc(v || DEFAULTS[secao].cor)}"></label>`;
      case "check": return `<label class="check"><input type="checkbox" name="${f.k}"${(f.k === "visivel" ? v !== false : v === true) ? " checked" : ""}> <span>${esc(f.label)}</span></label>`;
      case "image": return `
        <div class="field">${label}
          <div class="img-field">
            <div class="img-field__preview"></div>
            <div class="img-field__actions">
              <label class="btn btn--sm">Escolher imagem<input type="file" accept="image/jpeg,image/png,image/webp,image/gif"></label>
              <button class="btn btn--sm" type="button" data-img-clear>Remover</button>
              <span class="img-field__status"></span>
            </div>
          </div>${hint}
        </div>`;
      default: return `<label class="field">${label}<input type="text" name="${f.k}" value="${esc(v)}"${f.placeholder ? ` placeholder="${esc(f.placeholder)}"` : ""}>${hint}</label>`;
    }
  };

  let edit = null; // { secao, i, img }
  const dialog = $("#item-dialog");

  const openItem = (secao, i) => {
    const S = SEC[secao];
    const f = catFilter[secao];
    const it = i >= 0 ? data[S.list][i] : { ...DEFAULTS[secao], categoria: catOf(f) ? f : catsOf(secao)[0]?.id || "" };
    edit = { secao, i, img: it[S.imgKey] || "" };
    $("#item-title").textContent = i >= 0 ? `Editar ${S.label}` : S.novo;
    $("#item-fields").innerHTML = FIELDS[secao].map(fd => fd.pair ? `<div class="pair">${fd.pair.map(p => fieldHtml(p, it, secao)).join("")}</div>` : fieldHtml(fd, it, secao)).join("");
    $("#item-error").textContent = "";
    updateImgField();
    dialog.showModal();
    $("#item-fields [name=titulo]").focus();
  };

  const updateImgField = (status = "") => {
    const box = $("#item-fields .img-field");
    if (!box) return;
    const p = edit.img;
    $(".img-field__preview", box).innerHTML = p ? imgTag(p) : "Sem imagem";
    $("[data-img-clear]", box).hidden = !p;
    $(".img-field__status", box).textContent = status || (uploads.has(p) ? "Imagem nova: sobe quando você publicar." : p);
  };

  // Reduz pra no máx. 1280 px e converte (WebP; JPG onde o navegador não gera WebP).
  const shrink = (file, maxW = 1280) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(img.src);
      const s = Math.min(1, maxW / img.naturalWidth);
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => {
        if (b && b.type === "image/webp") return resolve(b);
        c.toBlob(j => j ? resolve(j) : reject(new Error("Não consegui converter a imagem.")), "image/jpeg", .88);
      }, "image/webp", .86);
    };
    img.onerror = () => { URL.revokeObjectURL(img.src); reject(new Error("Esse arquivo não é uma imagem que o navegador consiga abrir.")); };
    img.src = URL.createObjectURL(file);
  });
  const blobToB64 = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

  $("#item-fields").addEventListener("change", async e => {
    const input = e.target;
    if (input.type !== "file" || !input.files[0]) return;
    const file = input.files[0];
    input.value = "";
    $("#item-error").textContent = "";
    updateImgField("Preparando imagem…");
    try {
      const blob = await shrink(file);
      const nome = slug($("#item-fields [name=titulo]").value) || edit.secao;
      const path = `${SEC[edit.secao].imgDir}/${nome}-${Date.now().toString(36)}.${blob.type === "image/webp" ? "webp" : "jpg"}`;
      uploads.set(path, await blobToB64(blob));
      previews.set(path, URL.createObjectURL(blob));
      edit.img = path;
      updateImgField(`${Math.round(blob.size / 1024)} KB · sobe quando você publicar.`);
    } catch (err) {
      updateImgField();
      $("#item-error").textContent = err.message;
    }
  });
  $("#item-fields").addEventListener("click", e => {
    if (!e.target.closest("[data-img-clear]")) return;
    edit.img = "";
    updateImgField();
  });
  $$("[data-close]", dialog).forEach(b => b.addEventListener("click", () => dialog.close()));

  const ytId = s => {
    const m = s.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
    if (m) return m[1];
    return /^[\w-]{11}$/.test(s) ? s : "";
  };

  $("#item-form").addEventListener("submit", e => {
    e.preventDefault();
    const form = e.target, S = SEC[edit.secao], el = form.elements;
    $$(".is-invalid", form).forEach(x => x.classList.remove("is-invalid"));
    const errs = [];
    if (!el.titulo.value.trim()) errs.push([el.titulo, "Dê um título."]);
    let yt = "";
    if (edit.secao === "video" && el.youtube.value.trim()) {
      yt = ytId(el.youtube.value.trim());
      if (!yt) errs.push([el.youtube, "Não reconheci esse link do YouTube."]);
    }
    if (errs.length) {
      errs.forEach(([x]) => x.classList.add("is-invalid"));
      $("#item-error").textContent = errs[0][1];
      errs[0][0].focus();
      return;
    }

    const it = edit.i >= 0 ? data[S.list][edit.i] : {};
    for (const x of el) {
      if (!x.name) continue;
      it[x.name] = x.type === "checkbox" ? x.checked : x.value.trim();
    }
    if (edit.secao === "video") it.youtube = yt;
    it[S.imgKey] = edit.img;
    // Campo vazio opcional não vai pro JSON (o site cai no PT / no padrão).
    Object.keys(it).forEach(k => { if ((k.endsWith("_en") || k === "ctr") && !it[k]) delete it[k]; });
    if (it.destaque === false) delete it.destaque;

    if (edit.i < 0) data[S.list].unshift(it);
    dialog.close();
    changed();
    toast(edit.i < 0 ? "Adicionado. Publique pra ir pro site." : "Salvo. Publique pra ir pro site.");
  });

  // ---------- GitHub: carregar e publicar ----------
  const loadRemote = async () => {
    const ref = await gh(repoPath(`/git/ref/heads/${BRANCH}`));
    const commit = await gh(repoPath(`/git/commits/${ref.object.sha}`));
    const tree = await gh(repoPath(`/git/trees/${commit.tree.sha}`));
    const entry = tree.tree.find(e => e.path === DATA_PATH);
    if (!entry) throw new Error(`${DATA_PATH} não existe no branch ${BRANCH}. Faça push da versão com o painel primeiro.`);
    const blob = await gh(repoPath(`/git/blobs/${entry.sha}`));
    return { head: ref.object.sha, dataSha: entry.sha, data: JSON.parse(b64ToText(blob.content)) };
  };

  const publish = async () => {
    const semNome = data.categorias.find(c => !c.nome);
    if (semNome) { tab = "cats"; render(); return toast("Tem categoria sem nome. Dê um nome antes de publicar.", true); }
    setBusy("Publicando…");
    try {
      const ref = await gh(repoPath(`/git/ref/heads/${BRANCH}`));
      const head = ref.object.sha;
      const commit = await gh(repoPath(`/git/commits/${head}`));
      // Outros commits (código) tudo bem; só não pode ter mexido no data.json desde que abri.
      if (head !== base.head) {
        const tree = await gh(repoPath(`/git/trees/${commit.tree.sha}`));
        if (tree.tree.find(x => x.path === DATA_PATH)?.sha !== base.dataSha) {
          throw Object.assign(new Error("Os trabalhos foram alterados em outro lugar depois que você abriu o painel. Recarregue a página e refaça as mudanças."), { conflict: true });
        }
      }

      const json = serialize(data);
      const used = new Set([...data.videos.map(v => v.capa), ...data.thumbs.map(t => t.imagem)].filter(Boolean));
      const items = [];
      for (const [path, content] of uploads) {
        if (!used.has(path)) continue;
        const blob = await gh(repoPath("/git/blobs"), { method: "POST", body: JSON.stringify({ content, encoding: "base64" }) });
        items.push({ path, mode: "100644", type: "blob", sha: blob.sha });
      }
      items.push({ path: DATA_PATH, mode: "100644", type: "blob", content: json });

      const tree = await gh(repoPath("/git/trees"), { method: "POST", body: JSON.stringify({ base_tree: commit.tree.sha, tree: items }) });
      const next = await gh(repoPath("/git/commits"), { method: "POST", body: JSON.stringify({ message: "Painel: atualiza trabalhos e categorias", tree: tree.sha, parents: [head] }) });
      await gh(repoPath(`/git/refs/heads/${BRANCH}`), { method: "PATCH", body: JSON.stringify({ sha: next.sha, force: false }) });

      base = { head: next.sha, dataSha: tree.tree.find(x => x.path === DATA_PATH).sha };
      saved = json;
      used.forEach(p => uploads.delete(p));
      setBusy("");
      toast("Publicado! O site atualiza quando o deploy terminar (cerca de 1 min).", false, { href: `https://github.com/${REPO}/commit/${next.sha}`, label: "Ver commit" });
    } catch (err) {
      setBusy("");
      toast(errMsg(err), true);
    }
  };

  $("#publish").addEventListener("click", publish);
  $("#discard").addEventListener("click", () => {
    if (!confirm("Descartar tudo que você mudou desde a última publicação?")) return;
    data = JSON.parse(saved);
    render();
    toast("Mudanças descartadas.");
  });
  $("#logout").addEventListener("click", () => {
    if (dirty() && !confirm("Você tem mudanças não publicadas. Sair mesmo assim?")) return;
    tokenStore.clear();
    location.reload();
  });
  window.addEventListener("beforeunload", e => { if (dirty()) { e.preventDefault(); e.returnValue = ""; } });

  // ---------- Entrar ----------
  const normalize = d => ({ categorias: d.categorias || [], videos: d.videos || [], thumbs: d.thumbs || [] });

  const enter = async (tk, remember) => {
    token = tk;
    const [repo, user] = await Promise.all([gh(repoPath("")), gh("/user").catch(() => null)]);
    if (repo.permissions && !repo.permissions.push) {
      throw Object.assign(new Error(), { status: 403 });
    }
    const remote = await loadRemote();
    if (remember !== undefined) tokenStore.set(tk, remember);
    base = { head: remote.head, dataSha: remote.dataSha };
    data = normalize(remote.data);
    saved = serialize(data);

    if (user) $("#user").innerHTML = `${user.avatar_url ? `<img src="${esc(user.avatar_url)}&s=48" alt="">` : ""}${esc(user.login)}`;
    $("#login").hidden = true;
    $("#editor").hidden = false;
    $("#bar-actions").hidden = false;
    render();
  };

  const loginError = e =>
    e.status === 401 ? "Token inválido ou expirado."
    : e.status === 403 ? `Esse token não pode editar ${REPO}. Ele precisa de Contents: Read and write.`
    : e.status === 404 ? `Esse token não tem acesso a ${REPO}. Na criação, escolha esse repositório em "Only select repositories".`
    : e.message || "Não consegui falar com o GitHub. Confira a internet e tente de novo.";

  $$("[data-repo]").forEach(el => { el.textContent = REPO; });
  $$("[data-repo-name]").forEach(el => { el.textContent = REPO.split("/")[1] || REPO; });

  $("#login-form").addEventListener("submit", async e => {
    e.preventDefault();
    const tk = $("#token").value.trim(), btn = $("#login-btn"), err = $("#login-error");
    err.textContent = "";
    if (!REPO) { err.textContent = "Configure admin.repo no config.js."; return; }
    if (!tk) { err.textContent = "Cole o token."; $("#token").focus(); return; }
    btn.disabled = true; btn.textContent = "Entrando…";
    try {
      await enter(tk, $("#remember").checked);
      $("#token").value = "";
    } catch (ex) {
      err.textContent = loginError(ex);
    } finally {
      btn.disabled = false; btn.textContent = "Entrar";
    }
  });

  // Token salvo: entra direto. Se não servir mais, volta pro login.
  const savedToken = tokenStore.get();
  if (savedToken && REPO) {
    enter(savedToken).catch(ex => {
      if (ex.status === 401 || ex.status === 403 || ex.status === 404) tokenStore.clear();
      $("#login-error").textContent = loginError(ex);
    });
  }
})();
