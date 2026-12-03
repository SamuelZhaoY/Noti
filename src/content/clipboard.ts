import { t } from '../i18n';

/** Must be called directly from a click handler. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // The Clipboard API does not exist on plain http:// pages.
  const onCopy = (event: ClipboardEvent) => {
    event.clipboardData?.setData('text/plain', text);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('copy', onCopy, { capture: true });
  try {
    if (!document.execCommand('copy')) throw new Error(t('content.copyRefused'));
  } finally {
    window.removeEventListener('copy', onCopy, { capture: true });
  }
}
