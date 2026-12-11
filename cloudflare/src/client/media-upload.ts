const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface UploadedMedia { id: string; kind: string; position: number; content_type: string; byte_size: number }

const humanSize = (bytes: number): string => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

export const installMediaUploads = (form: HTMLFormElement): void => {
  const list = form.querySelector<HTMLElement>('[data-media-preview]');
  const error = form.querySelector<HTMLElement>('[data-media-error]');
  if (!list || !error) return;
  let session: Promise<void> | undefined;
  const slots = new Map<string, HTMLElement>();

  const showError = (message: string): void => { error.textContent = message; error.hidden = false; };
  const ensureSession = async (): Promise<void> => {
    session ??= fetch('/api/media/session', { method: 'POST', headers: { Accept: 'application/json' } }).then(async (response) => {
      if (!response.ok) {
        const payload = await response.json() as { message?: string };
        throw new Error(payload.message ?? 'Não foi possível iniciar o envio de imagens.');
      }
    });
    return session;
  };

  const remove = async (slot: string, id?: string): Promise<void> => {
    if (id) {
      const response = await fetch(`/api/media/uploads/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error('Não foi possível remover a imagem.');
    }
    slots.get(slot)?.remove(); slots.delete(slot);
  };

  const upload = async (file: File, kind: string, position: number): Promise<void> => {
    if (!ALLOWED_TYPES.has(file.type)) throw new Error(`${file.name}: use JPEG, PNG ou WebP.`);
    if (file.size <= 0 || file.size > MAX_BYTES) throw new Error(`${file.name}: o limite é 5 MB.`);
    const slot = `${kind}:${position}`;
    if (kind !== 'gallery' && slots.has(slot)) await remove(slot, slots.get(slot)?.dataset.mediaId);
    const previewUrl = URL.createObjectURL(file);
    const card = document.createElement('article');
    card.className = 'media-preview-card'; card.dataset.mediaSlot = slot;
    card.innerHTML = `<img alt="Pré-visualização de ${kind === 'logo' ? 'logomarca' : kind === 'cover' ? 'capa' : 'galeria'}"><div><strong>${kind === 'logo' ? 'Logomarca' : kind === 'cover' ? 'Capa' : `Galeria ${position + 1}`}</strong><small>${humanSize(file.size)} · ${file.type.replace('image/', '').toUpperCase()}</small><span role="status">Enviando…</span></div><button class="button button-secondary" type="button" disabled>Remover</button>`;
    card.querySelector<HTMLImageElement>('img')!.src = previewUrl;
    list.append(card); slots.set(slot, card);
    try {
      await ensureSession();
      const response = await fetch(`/api/media/uploads?kind=${encodeURIComponent(kind)}&position=${position}`, {
        method: 'PUT', headers: { 'Content-Type': file.type, Accept: 'application/json' }, body: file,
      });
      const payload = await response.json() as { data?: UploadedMedia; message?: string };
      if (!response.ok || !payload.data) throw new Error(payload.message ?? 'Não foi possível enviar a imagem.');
      card.dataset.mediaId = payload.data.id;
      card.querySelector<HTMLElement>('[role="status"]')!.textContent = 'Pronta';
      const button = card.querySelector<HTMLButtonElement>('button')!; button.disabled = false;
      button.addEventListener('click', () => { button.disabled = true; void remove(slot, payload.data?.id).catch((caught) => { button.disabled = false; showError(caught instanceof Error ? caught.message : 'Não foi possível remover.'); }); });
    } catch (caught) {
      card.remove(); slots.delete(slot);
      throw caught;
    } finally { URL.revokeObjectURL(previewUrl); }
  };

  form.querySelectorAll<HTMLInputElement>('[data-media-input]').forEach((input) => input.addEventListener('change', async () => {
    error.hidden = true; error.textContent = '';
    const kind = input.dataset.mediaInput ?? '';
    const files = [...(input.files ?? [])];
    input.value = '';
    try {
      if (kind === 'gallery') {
        const free = Array.from({ length: 6 }, (_, index) => index).filter((position) => !slots.has(`gallery:${position}`));
        if (files.length > free.length) throw new Error('A galeria aceita no máximo seis imagens.');
        for (let index = 0; index < files.length; index += 1) await upload(files[index]!, kind, free[index]!);
      } else if (files[0]) await upload(files[0], kind, 0);
    } catch (caught) { showError(caught instanceof Error ? caught.message : 'Não foi possível enviar a imagem.'); }
  }));
};
