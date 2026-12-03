import { t } from '../i18n';
import { createIcon } from '../shared/icons';

/** A tag input: Enter or a comma adds a tag; Backspace in the empty input removes the last. */
export class TagInput {
  private tags: string[] = [];
  private readonly input = document.createElement('input');

  constructor(
    private readonly container: HTMLElement,
    private readonly onChange: () => void,
  ) {
    this.input.placeholder = t('editor.tags');
    this.input.setAttribute('aria-label', t('editor.addTag'));
    this.input.addEventListener('keydown', (event) => {
      if (event.isComposing) return; // Enter is confirming input-method text.
      if (event.key === 'Enter') {
        event.preventDefault();
        this.commit();
      } else if (event.key === 'Backspace' && !this.input.value && this.tags.length) {
        this.update(this.tags.slice(0, -1));
      }
    });
    this.input.addEventListener('input', (event) => {
      if (!(event as InputEvent).isComposing && /[,，]/.test(this.input.value)) this.commit();
    });
    this.input.addEventListener('compositionend', () => {
      if (/[,，]/.test(this.input.value)) this.commit();
    });
    this.input.addEventListener('blur', () => this.commit());
    container.append(createIcon('tag'), this.input);
  }

  get value(): string[] {
    return this.tags;
  }

  /** Shows `tags` without reporting a change. */
  set(tags: string[]): void {
    this.tags = tags;
    for (const chip of this.container.querySelectorAll('.tag')) chip.remove();
    for (const tag of tags) {
      const chip = document.createElement('span');
      const remove = document.createElement('button');
      chip.className = 'tag';
      chip.textContent = tag;
      remove.type = 'button';
      remove.setAttribute('aria-label', t('editor.removeTag', { tag }));
      remove.append(createIcon('close'));
      remove.addEventListener('click', () => this.update(this.tags.filter((other) => other !== tag)));
      chip.append(remove);
      this.input.before(chip);
    }
    this.input.placeholder = tags.length ? '' : t('editor.tags');
  }

  /** Turns whatever has been typed into tags. */
  commit(): void {
    const added = this.input.value
      .split(/[,，]/)
      .map((tag) => tag.trim())
      .filter(Boolean);
    this.input.value = '';
    if (added.length) this.update([...new Set([...this.tags, ...added])]);
  }

  private update(tags: string[]): void {
    this.set(tags);
    this.onChange();
  }
}
