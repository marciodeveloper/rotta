import './styles.css';
import { fieldsForStep, validatePreRegistration, type PreRegistrationInput, type PublicConfig, type ValidationErrors } from '../shared/domain';
import { renderAdmin } from './admin';
import {
  addressFieldNames,
  applyCepLookupFailure,
  applyCepLookupResult,
  beginCepLookup,
  createCepAddressState,
  hasMismatchedAutomaticFields,
  prepareCepInput,
  setManualAddressField,
  type AddressFieldName,
  type CepAddressState,
  type CepLookupData,
} from './cep-address-state';
import { applyDigitMask, formatBrazilianPhone, formatPostalCode } from './input-masks';
import { installMediaUploads } from './media-upload';
import { receivedMessage } from './received-message';

const brandLockup = new URL('../../../assets/brand/rotta-lockup.svg', import.meta.url).href;
const brandMark = new URL('../../../assets/brand/rotta-mark.svg', import.meta.url).href;
const storyPhoto = new URL('../../../assets/photos/vassouras-igreja-praca.webp', import.meta.url).href;

document.querySelectorAll<HTMLImageElement>('[data-brand-lockup]').forEach((image) => { image.src = brandLockup; });
document.querySelectorAll<HTMLImageElement>('[data-brand-mark]').forEach((image) => { image.src = brandMark; });

const fallbackConfig: PublicConfig = {
  registrationOpen: false,
  emailDeliveryEnabled: false,
  cepLookupEnabled: false,
  mediaUploadEnabled: false,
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
              <label class="field" data-field-container="phone"><span>Telefone / WhatsApp</span><input id="field-phone" name="phone" inputmode="numeric" autocomplete="tel" placeholder="(24) 99999-9999" maxlength="15" required aria-describedby="phone-help"><small id="phone-help">Digite apenas os números; a formatação é automática.</small></label>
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
              <div class="cep-row">${inputTemplate('postal_code', 'CEP', 'inputmode="numeric" autocomplete="postal-code" maxlength="9"')}<button class="button button-secondary" type="button" data-cep-button ${config.cepLookupEnabled ? '' : 'disabled'}>Buscar CEP</button><span class="cep-status" data-cep-status role="status" aria-live="polite">${config.cepLookupEnabled ? '' : 'Consulta automática indisponível; preencha manualmente.'}</span></div>
              <div class="field-grid">
                <label class="field field-wide" data-field-container="street"><span>Logradouro</span><input id="field-street" name="street" maxlength="180" data-address-field="street"></label>
                <label class="field" data-field-container="street_number"><span>Número</span><input id="field-street_number" name="street_number" maxlength="30" data-address-field="street_number"></label>
                <label class="field" data-field-container="complement"><span>Complemento <i>opcional</i></span><input id="field-complement" name="complement" maxlength="100" data-address-field="complement"></label>
                <label class="field" data-field-container="neighborhood"><span>Bairro</span><input id="field-neighborhood" name="neighborhood" maxlength="120" data-address-field="neighborhood"></label>
                <label class="field" data-field-container="city"><span>Cidade</span><input id="field-city-public" name="city" maxlength="120" data-address-field="city" required></label>
                <label class="field" data-field-container="state"><span>UF</span><input id="field-state-public" name="state" maxlength="2" data-address-field="state" required></label>
              </div>
              <div class="address-confirmation" data-address-confirmation data-field-container="address_confirmation" hidden>
                <label class="check-field"><input type="checkbox" data-address-confirm><span>Revisei os campos preservados e confirmo que correspondem ao CEP informado.</span></label>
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
            <div class="step-heading"><span>04 / 04</span><h3 id="step-4-title" tabindex="-1">Revisão e privacidade</h3></div>
            <div class="review-note"><strong>Revise antes de enviar</strong><p>Confira cada seção. Após o envio, mandaremos um link de confirmação ao e-mail informado.</p></div>
            <div class="review-grid" data-review-summary aria-live="polite"></div>
            ${config.mediaUploadEnabled ? `<section class="media-uploader" aria-labelledby="media-title"><h4 id="media-title">Imagens do negócio <small>opcionais</small></h4><p>JPEG, PNG ou WebP, até 5 MB por imagem. Metadados sensíveis não são aceitos.</p><div class="media-inputs"><label class="button button-secondary">Adicionar logomarca<input type="file" accept="image/jpeg,image/png,image/webp" data-media-input="logo"></label><label class="button button-secondary">Adicionar capa<input type="file" accept="image/jpeg,image/png,image/webp" data-media-input="cover"></label><label class="button button-secondary">Adicionar galeria<input type="file" accept="image/jpeg,image/png,image/webp" multiple data-media-input="gallery"></label></div><div class="alert alert-error" data-media-error role="alert" hidden></div><div class="media-preview-grid" data-media-preview></div></section>` : `<div class="media-disabled"><strong>Imagens do negócio</strong><p>Upload preparado, mas desabilitado até a homologação do bucket R2 privado. Nenhum arquivo será aceito agora.</p></div>`}
            <h4 class="privacy-heading">Privacidade e consentimento</h4>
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

const renderReviewSummary = (form: HTMLFormElement): void => {
  const target = form.querySelector<HTMLElement>('[data-review-summary]');
  if (!target) return;
  const values = formValues(form);
  const address = values.address_mode === 'public_address'
    ? [values.street, values.street_number, values.complement, values.neighborhood, values.city, values.state, values.postal_code].filter(Boolean).join(', ')
    : `${values.city} / ${values.state} — ${values.service_area ?? ''}`;
  const section = (title: string, step: number, rows: Array<[string, string]>): string => `<article class="review-card"><header><h4>${title}</h4><button class="review-edit" type="button" data-edit-step="${step}" aria-label="Editar ${title}">Editar</button></header><dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value || '—')}</dd></div>`).join('')}</dl></article>`;
  target.innerHTML = [
    section('Identificação', 1, [['Tipo', values.applicant_type === 'company' ? 'Empresa' : 'Profissional'], ['Documento', values.document], ['Nome', values.business_name], ['Categoria', values.category], ['Descrição', values.short_description]]),
    section('Contato', 2, [['Responsável', values.responsible_name], ['E-mail', values.email], ['Telefone', values.phone], ['Website', values.website ?? ''], ['Instagram', values.instagram ?? '']]),
    section('Atendimento', 3, [['Modo', values.address_mode === 'public_address' ? 'Endereço público' : 'Área de atendimento'], ['Local', address]]),
  ].join('');
};

const installForm = (config: PublicConfig): void => {
  const form = document.querySelector<HTMLFormElement>('[data-registration-form]');
  if (!form) return;
  let step = 1;
  let submitting = false;
  let pendingPayload = '';
  let pendingIdempotencyKey = crypto.randomUUID();
  const summary = document.querySelector<HTMLElement>('[data-error-summary]');
  const cepState = cepStateFor(form);
  const confirmation = form.querySelector<HTMLInputElement>('[data-address-confirm]');
  const syncAddressFields = (): void => {
    addressFieldNames.forEach((field) => {
      const element = form.querySelector<HTMLInputElement>(`[data-address-field="${field}"]`);
      const fieldState = cepState.address.fields[field];
      if (!element) return;
      element.value = fieldState.value;
      element.dataset.valueOrigin = fieldState.origin;
      if (fieldState.sourceCep) element.dataset.cepSource = fieldState.sourceCep;
      else delete element.dataset.cepSource;
    });
  };
  const renderAddressConfirmation = (): void => {
    const container = form.querySelector<HTMLElement>('[data-address-confirmation]');
    const serviceMode = form.querySelector<HTMLInputElement>('[name="address_mode"]:checked')?.value === 'service_area';
    if (container) container.hidden = serviceMode || !cepState.address.manualConfirmationRequired;
  };
  const syncAddressMode = (): void => {
    const serviceMode = form.querySelector<HTMLInputElement>('[name="address_mode"]:checked')?.value === 'service_area';
    const publicBlock = form.querySelector<HTMLElement>('[data-public-address]');
    const serviceBlock = form.querySelector<HTMLElement>('[data-service-area]');
    if (!publicBlock || !serviceBlock) return;
    publicBlock.hidden = serviceMode;
    serviceBlock.hidden = !serviceMode;
    publicBlock.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select').forEach((field) => { field.disabled = serviceMode; });
    serviceBlock.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('input,textarea,select').forEach((field) => { field.disabled = !serviceMode; });
    renderAddressConfirmation();
  };
  const showStep = (nextStep: number, focusHeading = true): void => {
    step = Math.max(1, Math.min(4, nextStep));
    document.querySelectorAll<HTMLElement>('[data-step]').forEach((section) => { section.hidden = Number(section.dataset.step) !== step; });
    document.querySelectorAll<HTMLElement>('[data-progress]').forEach((item) => {
      const position = Number(item.dataset.progress);
      item.classList.toggle('is-active', position === step);
      item.classList.toggle('is-complete', position < step);
    });
    if (step === 4) renderReviewSummary(form);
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
    const errors: ValidationErrors = Object.fromEntries(Object.entries(allErrors).filter(([field]) => allowed.has(field)));
    const publicAddress = form.querySelector<HTMLInputElement>('[name="address_mode"]:checked')?.value === 'public_address';
    if (step === 3 && publicAddress && hasMismatchedAutomaticFields(cepState.address)) {
      errors.address_confirmation = 'Consulte novamente o CEP antes de revisar o endereço.';
    } else if (step === 3 && publicAddress && cepState.address.manualConfirmationRequired && !confirmation?.checked) {
      errors.address_confirmation = 'Confirme que os campos manuais preservados correspondem ao CEP informado.';
    }
    if (Object.keys(errors).length) { showErrors(errors); return false; }
    clearErrors(); return true;
  };

  form.querySelectorAll('[data-next]').forEach((button) => button.addEventListener('click', () => { if (validateStep()) showStep(step + 1); }));
  form.querySelectorAll('[data-previous]').forEach((button) => button.addEventListener('click', () => { clearErrors(); showStep(step - 1); }));
  form.addEventListener('click', (event) => {
    const edit = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-edit-step]');
    if (edit) { clearErrors(); showStep(Number(edit.dataset.editStep)); }
  });
  form.addEventListener('change', (event) => {
    const target = event.target as HTMLInputElement;
    if (target.name === 'applicant_type') document.querySelector('[data-document-label]')!.textContent = target.value === 'professional' ? 'CPF' : 'CNPJ';
    if (target.name === 'address_mode') syncAddressMode();
  });
  const phone = form.querySelector<HTMLInputElement>('[name="phone"]');
  phone?.addEventListener('input', () => applyDigitMask(phone, formatBrazilianPhone));
  const postalCode = form.querySelector<HTMLInputElement>('[name="postal_code"]');
  postalCode?.addEventListener('input', () => {
    applyDigitMask(postalCode, formatPostalCode);
    const digits = postalCode.value.replace(/\D/g, '');
    if (cepState.timer) window.clearTimeout(cepState.timer);
    const changed = prepareCepInput(cepState.address, digits);
    if (changed) {
      cepState.lastAutoAttemptCep = undefined;
      syncAddressFields();
      if (cepState.address.manualConfirmationRequired && confirmation) confirmation.checked = false;
      renderAddressConfirmation();
    }
    if (cepState.activeCep && cepState.activeCep !== digits) {
      cepState.sequence += 1;
      cepState.controller?.abort();
      cepState.controller = undefined;
      cepState.active = undefined;
      cepState.activeCep = undefined;
      const button = form.querySelector<HTMLButtonElement>('[data-cep-button]');
      if (button) { delete button.dataset.loading; button.disabled = false; button.textContent = 'Buscar CEP'; }
    }
    if (digits.length !== 8) {
      const status = form.querySelector<HTMLElement>('[data-cep-status]');
      if (status) status.textContent = 'Informe um CEP com 8 dígitos ou preencha o endereço manualmente.';
      return;
    }
    if (config.cepLookupEnabled && cepState.lastAutoAttemptCep !== digits) {
      cepState.lastAutoAttemptCep = digits;
      cepState.timer = window.setTimeout(() => { void lookupCep(form); }, 400);
    }
  });
  form.querySelectorAll<HTMLInputElement>('[data-address-field]').forEach((field) => field.addEventListener('input', (event) => {
    if (!(event as InputEvent).isTrusted) return;
    setManualAddressField(cepState.address, field.dataset.addressField as AddressFieldName, field.value.trim());
    field.dataset.valueOrigin = field.value.trim() ? 'manual' : 'empty';
    delete field.dataset.cepSource;
    if (cepState.address.manualConfirmationRequired && confirmation) confirmation.checked = false;
    renderAddressConfirmation();
  }));
  form.querySelector('[data-cep-button]')?.addEventListener('click', () => {
    const state = cepStateFor(form);
    if (state.timer) window.clearTimeout(state.timer);
    void lookupCep(form);
  });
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
      renderReceived(config.emailDeliveryEnabled);
    } catch {
      showErrors({ request: 'Não foi possível enviar agora. Tente novamente sem alterar os dados.' });
    } finally {
      submitting = false;
      if (button) { button.disabled = false; button.textContent = 'Enviar pré-cadastro'; }
    }
  });
  syncAddressMode();
  showStep(1, false);
  if (config.mediaUploadEnabled) installMediaUploads(form);
  if (config.registrationOpen && config.turnstileSiteKey) installTurnstile(config);
};

interface CepLookupState {
  timer?: number;
  controller?: AbortController;
  activeCep?: string;
  active?: Promise<void>;
  lastAutoAttemptCep?: string;
  sequence: number;
  cache: Map<string, CepLookupData>;
  address: CepAddressState;
}

const cepLookupStates = new WeakMap<HTMLFormElement, CepLookupState>();
const cepStateFor = (form: HTMLFormElement): CepLookupState => {
  const existing = cepLookupStates.get(form);
  if (existing) return existing;
  const state: CepLookupState = { sequence: 0, cache: new Map(), address: createCepAddressState() };
  cepLookupStates.set(form, state);
  return state;
};

const syncCepAddressToForm = (form: HTMLFormElement, state: CepAddressState): void => {
  addressFieldNames.forEach((field) => {
    const element = form.querySelector<HTMLInputElement>(`[data-address-field="${field}"]`);
    const fieldState = state.fields[field];
    if (!element) return;
    element.value = fieldState.value;
    element.dataset.valueOrigin = fieldState.origin;
    if (fieldState.sourceCep) element.dataset.cepSource = fieldState.sourceCep;
    else delete element.dataset.cepSource;
  });
  const confirmationContainer = form.querySelector<HTMLElement>('[data-address-confirmation]');
  if (confirmationContainer) confirmationContainer.hidden = !state.manualConfirmationRequired;
};

const applyCepResult = (form: HTMLFormElement, input: HTMLInputElement, postalCode: string, data: CepLookupData): void => {
  const state = cepStateFor(form);
  applyCepLookupResult(state.address, postalCode, data);
  syncCepAddressToForm(form, state.address);
  input.value = `${postalCode.slice(0, 5)}-${postalCode.slice(5)}`;
};

const cepSuccessMessage = (state: CepAddressState): string => {
  if (state.manualConfirmationRequired) return 'CEP localizado. Revise os campos manuais preservados e confirme a correspondência.';
  if (state.lookupStatus === 'partial') return 'CEP localizado. Complete os campos de endereço que não foram fornecidos.';
  return 'Dados do CEP preenchidos. Revise o endereço e informe o número.';
};

const lookupCep = (form: HTMLFormElement): Promise<void> => {
  const input = form.querySelector<HTMLInputElement>('[name="postal_code"]:not(:disabled)');
  const status = form.querySelector<HTMLElement>('[data-cep-status]');
  const button = form.querySelector<HTMLButtonElement>('[data-cep-button]');
  const postalCode = input?.value.replace(/\D/g, '') ?? '';
  if (postalCode.length !== 8 || !input) {
    if (status) status.textContent = 'Informe um CEP com 8 dígitos.';
    return Promise.resolve();
  }
  const state = cepStateFor(form);
  if (state.timer) window.clearTimeout(state.timer);
  const cached = state.cache.get(postalCode);
  if (cached) {
    applyCepResult(form, input, postalCode, cached);
    if (status) status.textContent = cepSuccessMessage(state.address);
    return Promise.resolve();
  }
  if (state.activeCep === postalCode && state.active) return state.active;
  state.controller?.abort();
  const controller = new AbortController();
  const sequence = ++state.sequence;
  state.controller = controller;
  state.activeCep = postalCode;
  beginCepLookup(state.address, postalCode);
  if (button) { button.dataset.loading = 'true'; button.disabled = true; button.textContent = 'Buscando…'; }
  if (status) status.textContent = 'Consultando CEP…';
  const lookup = (async (): Promise<void> => {
    try {
      const response = await fetch(`/api/cep?postal_code=${encodeURIComponent(postalCode)}`, { headers: { Accept: 'application/json' }, signal: controller.signal });
      let payload: { data?: CepLookupData; message?: string } = {};
      try { payload = await response.json() as typeof payload; } catch { /* resposta inválida é indisponibilidade */ }
      if (sequence !== state.sequence) return;
      if (!response.ok || !payload.data) {
        const failure = response.status === 404 ? 'not_found' : 'unavailable';
        applyCepLookupFailure(state.address, postalCode, failure);
        syncCepAddressToForm(form, state.address);
        if (status) status.textContent = failure === 'not_found'
          ? 'CEP não encontrado. Confira o número ou preencha o endereço manualmente.'
          : 'Consulta de CEP indisponível agora. Seus dados manuais foram preservados; preencha ou revise o endereço.';
        return;
      }
      state.cache.set(postalCode, payload.data);
      applyCepResult(form, input, postalCode, payload.data);
      if (status) status.textContent = cepSuccessMessage(state.address);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (sequence === state.sequence && status) {
        applyCepLookupFailure(state.address, postalCode, 'unavailable');
        syncCepAddressToForm(form, state.address);
        status.textContent = 'Consulta de CEP indisponível agora. Seus dados manuais foram preservados; preencha ou revise o endereço.';
      }
    } finally {
      if (sequence === state.sequence) {
        state.active = undefined;
        state.activeCep = undefined;
        state.controller = undefined;
        if (button) { delete button.dataset.loading; button.disabled = false; button.textContent = 'Buscar CEP'; }
      }
    }
  })();
  state.active = lookup;
  return lookup;
};

const installTurnstile = (config: PublicConfig): void => {
  const slot = document.querySelector<HTMLElement>('[data-turnstile-slot]');
  if (!slot || !config.turnstileSiteKey) return;
  const widget = document.createElement('div'); widget.className = 'cf-turnstile'; widget.dataset.sitekey = config.turnstileSiteKey; widget.dataset.action = config.turnstileAction; widget.dataset.theme = 'light'; slot.append(widget);
  const script = document.createElement('script'); script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; script.async = true; script.defer = true; document.head.append(script);
};

const renderReceived = (emailDeliveryEnabled: boolean): void => {
  const message = receivedMessage(emailDeliveryEnabled);
  main.innerHTML = `<section class="message-page"><article class="message-card"><div class="message-icon">✓</div><span class="form-kicker">Pré-cadastro recebido</span><h1>${escapeHtml(message.title)}</h1><p>${escapeHtml(message.description)}</p><p class="message-note">A resposta é deliberadamente neutra para proteger cadastros existentes.</p><a class="button button-primary" href="/">Voltar ao início</a></article></section>`;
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
