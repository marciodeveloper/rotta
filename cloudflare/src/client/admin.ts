interface AdminListItem {
  id: string;
  applicant_type: string;
  document_last_four: string;
  business_name: string;
  category: string;
  city: string;
  state: string;
  status: string;
  email_confirmed_at: string | null;
  created_at: string;
}

interface AdminDetail extends AdminListItem {
  document: string;
  short_description: string;
  responsible_name: string;
  email: string;
  phone: string;
  website: string | null;
  instagram: string | null;
  address_mode: string;
  postal_code: string | null;
  street: string | null;
  street_number: string | null;
  complement: string | null;
  neighborhood: string | null;
  service_area: string | null;
  marketing_opt_in: boolean;
  privacy_notice_version: string;
  updated_at: string;
}

interface ListResponse {
  data: AdminListItem[];
  pagination: { page: number; per_page: number; total: number; total_pages: number };
}

interface AdminMedia { id: string; kind: 'logo' | 'cover' | 'gallery'; position: number; content_type: string; byte_size: number }

const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>'"]/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[character] ?? character));

const statusLabel = (status: string): string => ({
  pending_email_confirmation: 'Aguardando confirmação', under_review: 'Em análise', approved: 'Aprovado', rejected: 'Rejeitado', archived: 'Arquivado',
}[status] ?? status);

const formatDate = (value: string | null): string => value ? new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(`${value.replace(' ', 'T')}Z`)) : '—';

export const renderAdmin = (main: HTMLElement): void => {
  document.title = 'Administração — ROTTA';
  main.innerHTML = `
    <section class="admin-shell">
      <header class="admin-heading"><div><span class="form-kicker">Área protegida</span><h1>Pré-cadastros ROTTA</h1><p>Consulta administrativa mínima. Dados pessoais aparecem somente no detalhe autorizado.</p></div><a class="button button-secondary" href="/">Voltar ao formulário</a></header>
      <form class="admin-filters" data-admin-filters>
        <label><span>Status</span><select name="status"><option value="">Todos</option><option value="pending_email_confirmation">Aguardando confirmação</option><option value="under_review">Em análise</option><option value="approved">Aprovado</option><option value="rejected">Rejeitado</option><option value="archived">Arquivado</option></select></label>
        <label><span>Cidade</span><input name="city" maxlength="120"></label>
        <label><span>Categoria</span><input name="category" maxlength="120"></label>
        <label><span>De</span><input name="from" type="date"></label>
        <label><span>Até</span><input name="to" type="date"></label>
        <label><span>Ordenar</span><select name="sort"><option value="created_at">Data</option><option value="business_name">Nome</option><option value="city">Cidade</option><option value="category">Categoria</option><option value="status">Status</option></select></label>
        <label><span>Direção</span><select name="direction"><option value="desc">Mais recentes</option><option value="asc">Mais antigos / A–Z</option></select></label>
        <button class="button button-primary" type="submit">Filtrar</button>
      </form>
      <div class="alert alert-error" role="alert" data-admin-error hidden></div>
      <div class="admin-summary" data-admin-summary aria-live="polite">Carregando…</div>
      <div class="admin-table-wrap"><table class="admin-table"><thead><tr><th>Cadastro</th><th>Categoria</th><th>Local</th><th>Status</th><th>Recebido</th><th></th></tr></thead><tbody data-admin-rows></tbody></table></div>
      <nav class="admin-pagination" aria-label="Paginação"><button class="button button-secondary" type="button" data-admin-previous>Anterior</button><span data-admin-page></span><button class="button button-secondary" type="button" data-admin-next>Próxima</button></nav>
      <dialog class="admin-detail" data-admin-detail><button class="admin-detail-close" type="button" aria-label="Fechar" data-admin-close>×</button><div data-admin-detail-content></div></dialog>
    </section>`;

  const filters = main.querySelector<HTMLFormElement>('[data-admin-filters]')!;
  const rows = main.querySelector<HTMLElement>('[data-admin-rows]')!;
  const summary = main.querySelector<HTMLElement>('[data-admin-summary]')!;
  const pageLabel = main.querySelector<HTMLElement>('[data-admin-page]')!;
  const previous = main.querySelector<HTMLButtonElement>('[data-admin-previous]')!;
  const next = main.querySelector<HTMLButtonElement>('[data-admin-next]')!;
  const error = main.querySelector<HTMLElement>('[data-admin-error]')!;
  const dialog = main.querySelector<HTMLDialogElement>('[data-admin-detail]')!;
  const detailContent = main.querySelector<HTMLElement>('[data-admin-detail-content]')!;
  let page = 1;
  let totalPages = 0;

  const showError = (message: string): void => { error.textContent = message; error.hidden = false; };
  const hideError = (): void => { error.hidden = true; error.textContent = ''; };

  const load = async (): Promise<void> => {
    hideError();
    rows.innerHTML = '<tr><td colspan="6">Carregando…</td></tr>';
    const query = new URLSearchParams(new FormData(filters) as unknown as Record<string, string>);
    query.set('page', String(page)); query.set('per_page', '25');
    try {
      const response = await fetch(`/api/admin/pre-registrations?${query}`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const payload = await response.json() as ListResponse & { message?: string };
      if (!response.ok) throw new Error(payload.message ?? 'Não foi possível consultar os cadastros.');
      totalPages = payload.pagination.total_pages;
      rows.innerHTML = payload.data.length ? payload.data.map((item) => `<tr>
        <td><strong>${escapeHtml(item.business_name)}</strong><small>${escapeHtml(item.applicant_type === 'company' ? 'Empresa' : 'Profissional')} · documento final ${escapeHtml(item.document_last_four)}</small></td>
        <td>${escapeHtml(item.category)}</td><td>${escapeHtml(item.city)} / ${escapeHtml(item.state)}</td>
        <td><span class="status-pill status-${escapeHtml(item.status)}">${escapeHtml(statusLabel(item.status))}</span></td><td>${escapeHtml(formatDate(item.created_at))}</td>
        <td><button class="button button-secondary" type="button" data-admin-open="${escapeHtml(item.id)}">Detalhes</button></td></tr>`).join('') : '<tr><td colspan="6">Nenhum pré-cadastro encontrado.</td></tr>';
      summary.textContent = `${payload.pagination.total} cadastro(s) encontrado(s).`;
      pageLabel.textContent = `Página ${payload.pagination.page} de ${Math.max(1, totalPages)}`;
      previous.disabled = page <= 1; next.disabled = page >= totalPages;
    } catch (caught) {
      rows.innerHTML = '<tr><td colspan="6">Consulta indisponível.</td></tr>';
      showError(caught instanceof Error ? caught.message : 'Consulta indisponível.');
    }
  };

  const openDetail = async (id: string): Promise<void> => {
    hideError(); detailContent.innerHTML = '<p>Carregando detalhes…</p>'; dialog.showModal();
    try {
      const [response, mediaResponse] = await Promise.all([
        fetch(`/api/admin/pre-registrations/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' }),
        fetch(`/api/admin/pre-registrations/${encodeURIComponent(id)}/media`, { headers: { Accept: 'application/json' }, credentials: 'same-origin' }),
      ]);
      const payload = await response.json() as { data?: AdminDetail; message?: string };
      if (!response.ok || !payload.data) throw new Error(payload.message ?? 'Detalhe indisponível.');
      const mediaPayload = mediaResponse.ok ? await mediaResponse.json() as { data?: AdminMedia[] } : { data: [] };
      const item = payload.data;
      const address = item.address_mode === 'public_address'
        ? [item.street, item.street_number, item.complement, item.neighborhood, item.city, item.state, item.postal_code].filter(Boolean).join(', ')
        : `${item.city} / ${item.state} — ${item.service_area ?? ''}`;
      detailContent.innerHTML = `<span class="form-kicker">Detalhe autorizado</span><h2>${escapeHtml(item.business_name)}</h2>
        <dl class="admin-detail-grid">
          <div><dt>Status</dt><dd>${escapeHtml(statusLabel(item.status))}</dd></div><div><dt>Recebido</dt><dd>${escapeHtml(formatDate(item.created_at))}</dd></div>
          <div><dt>Documento</dt><dd>${escapeHtml(item.document)}</dd></div><div><dt>Responsável</dt><dd>${escapeHtml(item.responsible_name)}</dd></div>
          <div><dt>E-mail</dt><dd>${escapeHtml(item.email)}</dd></div><div><dt>Telefone</dt><dd>${escapeHtml(item.phone)}</dd></div>
          <div><dt>Categoria</dt><dd>${escapeHtml(item.category)}</dd></div><div><dt>Localização</dt><dd>${escapeHtml(address)}</dd></div>
          <div><dt>Website</dt><dd>${escapeHtml(item.website ?? '—')}</dd></div><div><dt>Instagram</dt><dd>${escapeHtml(item.instagram ?? '—')}</dd></div>
          <div><dt>Marketing</dt><dd>${item.marketing_opt_in ? 'Aceito' : 'Não aceito'}</dd></div><div><dt>Aviso</dt><dd>${escapeHtml(item.privacy_notice_version)}</dd></div>
        </dl><section class="admin-description"><h3>Descrição</h3><p>${escapeHtml(item.short_description)}</p></section>
        ${(mediaPayload.data ?? []).length ? `<section class="admin-media"><h3>Imagens privadas</h3><div>${(mediaPayload.data ?? []).map((media) => `<figure><img src="/api/admin/pre-registrations/${encodeURIComponent(id)}/media/${encodeURIComponent(media.id)}" alt="${media.kind === 'logo' ? 'Logomarca' : media.kind === 'cover' ? 'Imagem de capa' : `Imagem ${media.position + 1} da galeria`}" loading="lazy"><figcaption>${media.kind === 'logo' ? 'Logomarca' : media.kind === 'cover' ? 'Capa' : `Galeria ${media.position + 1}`}</figcaption></figure>`).join('')}</div></section>` : ''}`;
    } catch (caught) {
      detailContent.innerHTML = `<div class="alert alert-error">${escapeHtml(caught instanceof Error ? caught.message : 'Detalhe indisponível.')}</div>`;
    }
  };

  filters.addEventListener('submit', (event) => { event.preventDefault(); page = 1; void load(); });
  previous.addEventListener('click', () => { if (page > 1) { page -= 1; void load(); } });
  next.addEventListener('click', () => { if (page < totalPages) { page += 1; void load(); } });
  rows.addEventListener('click', (event) => { const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-admin-open]'); if (button?.dataset.adminOpen) void openDetail(button.dataset.adminOpen); });
  main.querySelector('[data-admin-close]')?.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  void load();
};
