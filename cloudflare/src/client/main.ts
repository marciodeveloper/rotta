import './styles.css';
import { fieldsForStep, validatePreRegistration, type PreRegistrationInput, type PublicConfig, type ValidationErrors } from '../shared/domain';
import { renderAdmin } from './admin';

const brandLockup = new URL('../../../assets/brand/rotta-lockup.svg', import.meta.url).href;
const brandMark = new URL('../../../assets/brand/rotta-mark.svg', import.meta.url).href;
const storyPhoto = new URL('../../../assets/photos/vassouras-igreja-praca.webp', import.meta.url).href;

document.querySelectorAll<HTMLImageElement>('[data-brand-lockup]').forEach((image) => { image.src = brandLockup; });
document.querySelectorAll<HTMLImageElement>('[data-brand-mark]').forEach((image) => { image.src = brandMark; });

const fallbackConfig: PublicConfig = {
  registrationOpen: false,
  blockedReason: 'privacy_not_approved',
  turnstileSiteKey: null,
  turnstileAction: 'pre_registration',
  categories: ['Artesanato', 'Bem-estar', 'Comércio', 'Cultura', 'Educação', 'Gastronomia', 'Hospedagem', 'Serviços profissionais', 'Turismo', 'Outros'],
  privacyNotice: {
    version: 'draft-cloudflare-2026.01',
    title: 'Aviso de privacidade — versão de trabalho',
    content: 'Este aviso é um rascunho operacional e depende de aprovação antes da coleta pública. Os dados serão usados para receber, validar e avaliar o interesse de empresas e profissionais em participar futuramente da ROTTA.',
    controllerName: 'ROTTA — controlador a confirmar',
    contactEmail: 'privacidade@example.test',
    purpose: 'Receber, confirmar e avaliar manifestações de interesse para possível inclusão futura na ROTTA.',
    legalBasis: null,
    retentionDays: null,
    status: 'draft',
  },
};

const main = document.querySelector<HTMLElement>('main');
if (!main) throw new Error('Main content container not found.');

const escapeHtml = (value: string): string => value.replace(/[&<>'"]/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[character] ?? character));

const loadConfig = async (): Promise<PublicConfig> => {
  try {
    const response = await fetch('/api/config', { headers: { Accept: 'application/json' } });
    if (!response.ok) return fallbackConfig;
    return await response.json() as PublicConfig;
  } catch {
    return fallbackConfig;
  }
};

const blockedMessage = (reason: PublicConfig['blockedReason']): string => ({
  collection_disabled: 'Ambiente de homologação: a coleta permanece desabilitada até autorização explícita.',
  privacy_not_approved: 'O pré-cadastro permanece bloqueado até a publicação do aviso de privacidade aprovado.',
  turnstile_unconfigured: 'Turnstile ainda não configurado. O envio público permanece bloqueado.',
}[reason ?? 'collection_disabled']);

const inputTemplate = (name: string, label: string, options = ''): string => `
  <label class="field" data-field-container="${name}"><span>${label}</span><input id="field-${name}" name="${name}" ${options}></label>`;

const renderForm = (config: PublicConfig): void => {
  const categoryOptions = config.categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
  main.innerHTML = `
    <section class="prelaunch-shell">
      <aside class="prelaunch-story" aria-labelledby="page-title">
        <img class="story-photo" src="${storyPhoto}" alt="Igreja histórica e praça de Vassouras">
        <div class="story-shade"></div>
        <div class="story-content">
          <div class="eyebrow"><span></span> Negócios · Profissionais · Território</div>
          <h1 id="page-title">Seu trabalho também conta a <em>história deste lugar.</em></h1>
          <p>Apresente seu negócio ou atuação profissional para a fase de pré-cadastro da ROTTA.</p>
          <div class="story-note"><strong>Importante</strong><span>O envio será analisado e não representa aprovação ou publicação automática.</span></div>
        </div>
      </aside>
      <div class="form-panel" data-form-root>
        <div class="form-intro"><span class="form-kicker">Manifestação de interesse</span><h2>Comece seu pré-cadastro</h2><p>Leva cerca de 5 minutos. Seus dados serão usados exclusivamente para confirmação e avaliação.</p></div>
        ${config.registrationOpen ? '' : `<div class="integration-pending" role="status"><strong>Coleta desabilitada.</strong> ${escapeHtml(blockedMessage(config.blockedReason))} Você pode navegar e validar o fluxo localmente; nenhum dado será enviado.</div>`}
        <div class="alert alert-error" role="alert" tabindex="-1" data-error-summary hidden><strong>Revise os campos indicados.</strong><ul></ul></div>
        <form data-registration-form novalidate>
          <input class="honeypot" type="text" name="company_website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <input type="hidden" name="privacy_notice_version" value="${escapeHtml(config.privacyNotice.version)}">
          <ol class="progress" aria-label="Progresso do formulário">
            ${['Identificação', 'Contato', 'Endereço', 'Revisão'].map((label, index) => `<li data-progress="${index + 1}"><span>${index + 1}</span><small>${label}</small></li>`).join('')}
          </ol>
          <section class="form-step" data-step="1" aria-labelledby="step-1-title">
            <div class="step-heading"><span>01 / 04</span><h3 id="step-1-title" tabindex="-1">Identificação</h3></div>
            <fieldset class="choice-grid" data-field-container="applicant_type"><legend>Como deseja se cadastrar?</legend>
              <label><input id="field-applicant_type" type="radio" name="applicant_type" value="company" checked><span><strong>Empresa</strong><small>CNPJ</small></span></label>
              <label><input type="radio" name="applicant_type" value="professional"><span><strong>Profissional</strong><small>CPF</small></span></label>
            </fieldset>
            <div class="field-grid">
              <label class="field" data-field-container="document"><span data-document-label>CNPJ</span><input id="field-document" name="document" autocomplete="off" required aria-describedby="document-help"><small id="document-help">Aceita CNPJ numérico ou alfanumérico. A validação matemática não comprova cadastro ativo nem titularidade.</small></label>
              ${inputTemplate('business_name', 'Nome comercial ou profissional', 'maxlength="160" required')}
              <label class="field" data-field-container="category"><span>Categoria</span><select id="field-category" name="category" required><option value="">Selecione</option>${categoryOptions}</select></label>
              <label class="field field-wide" data-field-container="short_description"><span>Descrição curta</span><textarea id="field-short_description" name="short_description" minlength="20" maxlength="500" rows="4" required aria-describedby="description-help"></textarea><small id="description-help">Entre 20 e 500 caracteres.</small></label>
            </div>
            <div class="step-actions"><button class="button button-primary" type="button" data-next>Continuar <span>→</span></button></div>
          </section>
          <section class="form-step" data-step="2" aria-labelledby="step-2-title" hidden>
            <div class="step-heading"><span>02 / 04</span><h3 id="step-2-title" tabindex="-1">Contato</h3></div>
            <div class="field-grid">
              <label class="field field-wide" data-field-container="responsible_name"><span>Nome do responsável</span><input id="field-responsible_name" name="responsible_name" maxlength="160" autocomplete="name" required></label>
              ${inputTemplate('email', 'E-mail', 'type="email" maxlength="254" autocomplete="email" required')}
              ${inputTemplate('phone', 'Telefone / WhatsApp', 'inputmode="tel" autocomplete="tel" placeholder="(24) 99999-9999" required')}
              ${inputTemplate('website', 'Website <i>opcional</i>', 'type="url" placeholder="https://" maxlength="500"')}
              ${inputTemplate('instagram', 'Instagram <i>opcional</i>', 'placeholder="@seuperfil" maxlength="31"')}
            </div>
            <div class="step-actions"><button class="button button-secondary" type="button" data-previous>Voltar</button><button class="button button-primary" type="button" data-next>Continuar <span>→</span></button></div>
          </section>
          <section class="form-step" data-step="3" aria-labelledby="step-3-title" hidden>
            <div class="step-heading"><span>03 / 04</span><h3 id="step-3-title" tabindex="-1">Endereço profissional</h3></div>
            <fieldset class="choice-grid" data-field-container="address_mode"><legend>Como você atende?</legend>
              <label><input id="field-address_mode" type="radio" name="address_mode" value="public_address" checked><span><strong>Endereço público</strong><small>Loja, escritório ou espaço</small></span></label>
              <label><input type="radio" name="address_mode" value="service_area"><span><strong>Área de atendimento</strong><small>Sem ponto físico público</small></span></label>
            </fieldset>
            <div data-public-address>
              <div class="cep-row">${inputTemplate('postal_code', 'CEP', 'inputmode="numeric" autocomplete="postal-code" maxlength="9"')}<button class="button button-secondary" type="button" data-cep-button>Buscar CEP</button><span class="cep-status" data-cep-status role="status" aria-live="polite"></span></div>
              <div class="field-grid">
                <label class="field field-wide" data-field-container="street"><span>Logradouro</span><input id="field-street" name="street" maxlength="180" data-address-field="street"></label>
                ${inputTemplate('street_number', 'Número', 'maxlength="30"')}
                ${inputTemplate('complement', 'Complemento <i>opcional</i>', 'maxlength="100"')}
                <label class="field" data-field-container="neighborhood"><span>Bairro</span><input id="field-neighborhood" name="neighborhood" maxlength="120" data-address-field="neighborhood"></label>
                <label class="field" data-field-container="city"><span>Cidade</span><input id="field-city-public" name="city" maxlength="120" data-address-field="city" required></label>
                <label class="field" data-field-container="state"><span>UF</span><input id="field-state-public" name="state" maxlength="2" data-address-field="state" required></label>
              </div>
              <input type="hidden" name="google_place_id"><input type="hidden" name="latitude"><input type="hidden" name="longitude">
            </div>
            <div class="field-grid" data-service-area hidden>
              <label class="field" data-field-container="city"><span>Cidade-base</span><input id="field-city-service" name="city" maxlength="120" required disabled></label>
              <label class="field" data-field-container="state"><span>UF</span><input id="field-state-service" name="state" maxlength="2" required disabled></label>
              <label class="field field-wide" data-field-container="service_area"><span>Área de atendimento</span><textarea id="field-service_area" name="service_area" rows="3" maxlength="300" placeholder="Ex.: Vassouras, Miguel Pereira e região" disabled></textarea></label>
            </div>
            <div class="step-actions"><button class="button button-secondary" type="button" data-previous>Voltar</button><button class="button button-primary" type="button" data-next>Revisar <span>→</span></button></div>
          </section>
          <section class="form-step" data-step="4" aria-labelledby="step-4-title" hidden>
            <div class="step-heading"><span>04 / 04</span><h3 id="step-4-title" tabindex="-1">Privacidade e envio</h3></div>
            <div class="review-note"><strong>Antes de enviar</strong><p>Confirme os dados nas etapas anteriores. Após o envio, mandaremos um link de confirmação ao e-mail informado.</p></div>
            <div class="media-disabled"><strong>Imagens do negócio</strong><p>Upload de fotos permanece desabilitado nesta primeira entrega Cloudflare. Nenhum arquivo será aceito pela API.</p></div>
            <article class="privacy-card" tabindex="0" aria-label="Aviso de privacidade"><span data-privacy-version></span><h4 data-privacy-title></h4><p data-privacy-content></p><dl><div><dt>Finalidade</dt><dd data-privacy-purpose></dd></div><div><dt>Controlador</dt><dd data-privacy-controller></dd></div><div><dt>Contato</dt><dd data-privacy-contact></dd></div><div><dt>Base legal e retenção</dt><dd data-privacy-legal></dd></div></dl></article>
            <div data-field-container="privacy_accepted"><label class="check-field"><input id="field-privacy_accepted" type="checkbox" name="privacy_accepted" value="1" required><span>Li e aceito o aviso de privacidade apresentado.</span></label></div>
            <label class="check-field"><input type="checkbox" name="marketing_opt_in" value="1"><span>Quero receber novidades da ROTTA. <small>Opcional e desmarcado por padrão.</small></span></label>
            <div data-field-container="cf-turnstile-response" data-turnstile-slot>${config.registrationOpen ? '' : `<div class="integration-pending" role="status">${escapeHtml(blockedMessage(config.blockedReason))}</div>`}</div>
            <div class="step-actions"><button class="button button-secondary" type="button" data-previous>Voltar</button><button class="button button-primary" type="submit" ${config.registrationOpen ? '' : 'disabled'}>Enviar pré-cadastro</button></div>
          </section>
        </form>
      </div>
    </section>`;

  populatePrivacy(config);
  installForm(config);
};

const populatePrivacy = (config: PublicConfig): void => {
  const set = (selector: string, value: string): void => { const node = document.querySelector(selector); if (node) node.textContent = value; };
  const notice = config.privacyNotice;
  set('[data-privacy-version]', `Versão ${notice.version} · ${notice.status.toUpperCase()}`);
  set('[data-privacy-title]', notice.title);
  set('[data-privacy-content]', notice.content);
  set('[data-privacy-purpose]', notice.purpose);
  set('[data-privacy-controller]', notice.controllerName);
  set('[data-privacy-contact]', notice.contactEmail);
  set('[data-privacy-legal]', notice.legalBasis && notice.retentionDays ? `${notice.legalBasis} · ${notice.retentionDays} dias` : 'Pendentes de aprovação jurídica.');
};

const formValues = (form: HTMLFormElement): PreRegistrationInput => {
  const data = new FormData(form);
  const string = (name: string): string => String(data.get(name) ?? '').trim();
  return {
    applicant_type: string('applicant_type') as PreRegistrationInput['applicant_type'], document: string('document'),
    business_name: string('business_name'), category: string('category'), short_description: string('short_description'),
    responsible_name: string('responsible_name'), email: string('email'), phone: string('phone'), website: string('website'), instagram: string('instagram'),
    address_mode: string('address_mode') as PreRegistrationInput['address_mode'], postal_code: string('postal_code'), street: string('street'), street_number: string('street_number'),
    complement: string('complement'), neighborhood: string('neighborhood'), city: string('city'), state: string('state'), service_area: string('service_area'),
    google_place_id: string('google_place_id'), latitude: string('latitude'), longitude: string('longitude'),
    marketing_opt_in: data.has('marketing_opt_in'), privacy_accepted: data.has('privacy_accepted'), privacy_notice_version: string('privacy_notice_version'),
    'cf-turnstile-response': string('cf-turnstile-response'), company_website: string('company_website'),
  };
};

const installForm = (config: PublicConfig): void => {
  const form = document.querySelector<HTMLFormElement>('[data-registration-form]');
  if (!form) return;
  let step = 1;
  let submitting = false;
  let pendingPayload = '';
  let pendingIdempotencyKey = crypto.randomUUID();
  const summary = document.querySelector<HTMLElement>('[data-error-summary]');
  const showStep = (nextStep: number, focusHeading = true): void => {
    step = Math.max(1, Math.min(4, nextStep));
    document.querySelectorAll<HTMLElement>('[data-step]').forEach((section) => { section.hidden = Number(section.dataset.step) !== step; });
    document.querySelectorAll<HTMLElement>('[data-progress]').forEach((item) => {
      const position = Number(item.dataset.progress);
      item.classList.toggle('is-active', position === step);
      item.classList.toggle('is-complete', position < step);
    });
    if (focusHeading) document.querySelector<HTMLElement>(`[data-step="${step}"] h3`)?.focus();
  };
  const clearErrors = (): void => {
    form.querySelectorAll('.field-error').forEach((node) => node.remove());
    form.querySelectorAll('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
    if (summary) summary.hidden = true;
  };
  const showErrors = (errors: ValidationErrors): void => {
    clearErrors();
    const list = summary?.querySelector('ul');
    list?.replaceChildren();
    Object.entries(errors).forEach(([field, message]) => {
      const container = form.querySelector<HTMLElement>(`[data-field-container="${field}"]`);
      const input = form.querySelector<HTMLElement>(`[name="${field}"]:not(:disabled)`);
      input?.setAttribute('aria-invalid', 'true');
      if (container) {
        const error = document.createElement('p'); error.className = 'field-error'; error.textContent = message; container.append(error);
      }
      const item = document.createElement('li'); item.textContent = message; list?.append(item);
    });
    if (summary) { summary.hidden = false; summary.focus(); }
  };
  const validateStep = (): boolean => {
    const allErrors = validatePreRegistration(formValues(form));
    const allowed = new Set(fieldsForStep(step));
    const errors = Object.fromEntries(Object.entries(allErrors).filter(([field]) => allowed.has(field)));
    if (Object.keys(errors).length) { showErrors(errors); return false; }
    clearErrors(); return true;
  };

  document.querySelectorAll('[data-next]').forEach((button) => button.addEventListener('click', () => { if (validateStep()) showStep(step + 1); }));
  document.querySelectorAll('[data-previous]').forEach((button) => button.addEventListener('click', () => { clearErrors(); showStep(step - 1); }));
  form.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.name === 'applicant_type') document.querySelector('[data-document-label]')!.textContent = target.value === 'professional' ? 'CPF' : 'CNPJ';
    if (target.name === 'address_mode') {
      const service = target.value === 'service_area';
      const publicBlock = document.querySelector<HTMLElement>('[data-public-address]')!;
      const serviceBlock = document.querySelector<HTMLElement>('[data-service-area]')!;
      publicBlock.hidden = service; serviceBlock.hidden = !service;
      publicBlock.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea').forEach((field) => { field.disabled = service; });
      serviceBlock.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea').forEach((field) => { field.disabled = !service; });
    }
  });
  document.querySelector('[data-cep-button]')?.addEventListener('click', () => lookupCep(form));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submitting || !config.registrationOpen || !validateStep()) return;
    submitting = true;
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Enviando…'; }
    try {
      const body = JSON.stringify(formValues(form));
      if (body !== pendingPayload) { pendingPayload = body; pendingIdempotencyKey = crypto.randomUUID(); }
      const response = await fetch('/api/pre-registrations', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Idempotency-Key': pendingIdempotencyKey },
        body,
      });
      const payload = await response.json() as { errors?: ValidationErrors; message?: string };
      if (response.status === 422 && payload.errors) {
        showErrors(payload.errors);
        (window as typeof window & { turnstile?: { reset: () => void } }).turnstile?.reset();
        return;
      }
      if (!response.ok) throw new Error(payload.message ?? 'request_failed');
      renderReceived();
    } catch {
      showErrors({ request: 'Não foi possível enviar agora. Tente novamente sem alterar os dados.' });
    } finally {
      submitting = false;
      if (button) { button.disabled = false; button.textContent = 'Enviar pré-cadastro'; }
    }
  });
  showStep(1, false);
  if (config.registrationOpen && config.turnstileSiteKey) installTurnstile(config);
};

const lookupCep = async (form: HTMLFormElement): Promise<void> => {
  const input = form.querySelector<HTMLInputElement>('[name="postal_code"]:not(:disabled)');
  const status = document.querySelector<HTMLElement>('[data-cep-status]');
  const postalCode = input?.value.replace(/\D/g, '') ?? '';
  if (postalCode.length !== 8) { if (status) status.textContent = 'Informe um CEP com 8 dígitos.'; return; }
  if (status) status.textContent = 'Buscando…';
  try {
    const response = await fetch(`/api/cep?postal_code=${encodeURIComponent(postalCode)}`, { headers: { Accept: 'application/json' } });
    const payload = await response.json() as { data?: Record<string, string>; message?: string };
    if (!response.ok || !payload.data) throw new Error(payload.message);
    (['street', 'neighborhood', 'city', 'state'] as const).forEach((field) => {
      const element = form.querySelector<HTMLInputElement>(`[data-address-field="${field}"]`);
      if (element) element.value = payload.data?.[field] ?? '';
    });
    if (input) input.value = `${postalCode.slice(0, 5)}-${postalCode.slice(5)}`;
    if (status) status.textContent = 'Endereço preenchido. Revise antes de continuar.';
  } catch (error) {
    if (status) status.textContent = error instanceof Error && error.message ? error.message : 'Não foi possível consultar o CEP. Preencha manualmente.';
  }
};

const installTurnstile = (config: PublicConfig): void => {
  const slot = document.querySelector<HTMLElement>('[data-turnstile-slot]');
  if (!slot || !config.turnstileSiteKey) return;
  const widget = document.createElement('div'); widget.className = 'cf-turnstile'; widget.dataset.sitekey = config.turnstileSiteKey; widget.dataset.action = config.turnstileAction; widget.dataset.theme = 'light'; slot.append(widget);
  const script = document.createElement('script'); script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; script.async = true; script.defer = true; document.head.append(script);
};

const renderReceived = (): void => {
  main.innerHTML = `<section class="message-page"><article class="message-card"><div class="message-icon">✓</div><span class="form-kicker">Pré-cadastro recebido</span><h1>Confira seu e-mail.</h1><p>Se os dados puderam ser recebidos, enviamos um link para confirmar o endereço informado.</p><p class="message-note">A resposta é deliberadamente neutra para proteger cadastros existentes.</p><a class="button button-primary" href="/">Voltar ao início</a></article></section>`;
};

const renderConfirmation = (token: string): void => {
  main.innerHTML = `<section class="message-page"><article class="message-card"><div class="message-icon">@</div><span class="form-kicker">Confirmação de e-mail</span><h1>Confirme sua participação.</h1><p>Apenas abrir esta página não utiliza o link. Confirme abaixo para mover o pré-cadastro para análise.</p><div class="alert" data-confirm-status hidden></div><button class="button button-primary" data-confirm-button>Confirmar meu e-mail</button></article></section>`;
  document.querySelector('[data-confirm-button]')?.addEventListener('click', async () => {
    const button = document.querySelector<HTMLButtonElement>('[data-confirm-button]')!;
    const status = document.querySelector<HTMLElement>('[data-confirm-status]')!;
    button.disabled = true;
    try {
      const response = await fetch(`/api/confirm-email/${encodeURIComponent(token)}`, { method: 'POST', headers: { Accept: 'application/json' } });
      status.textContent = response.ok ? 'E-mail confirmado. Seu pré-cadastro seguirá para análise.' : 'Não foi possível confirmar este link. Ele pode estar expirado ou já ter sido utilizado.';
      status.className = `alert ${response.ok ? 'alert-success' : 'alert-error'}`; status.hidden = false;
    } catch {
      status.textContent = 'Não foi possível confirmar agora. Tente novamente.'; status.className = 'alert alert-error'; status.hidden = false; button.disabled = false;
    }
  });
};

const confirmationMatch = location.pathname.match(/^\/confirmar-email\/([A-Za-z0-9_-]{43})$/);
if (location.pathname === '/admin' || location.pathname === '/admin/') renderAdmin(main);
else if (confirmationMatch?.[1]) renderConfirmation(confirmationMatch[1]);
else loadConfig().then(renderForm);
