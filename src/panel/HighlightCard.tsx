import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import { noteToText, renderNote } from '../note/schema';
import { formatDateTime } from '../shared/format';
import { request } from '../shared/messages';
import { COLOR_HEX, type Highlight, type NoteDoc } from '../shared/types';
import { Icon } from './Icon';

function NoteBody({ note }: { note: NoteDoc }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      ref.current?.replaceChildren(renderNote(note));
    } catch {
      ref.current?.replaceChildren(noteToText(note));
    }
  }, [note]);
  return <div class="note-content card-note" ref={ref} />;
}

interface Props {
  highlight: Highlight;
  run: (action: () => Promise<unknown>) => void;
}

export function HighlightCard({ highlight, run }: Props) {
  const { id, text, color, note, tags, createdAt } = highlight;
  const [confirming, setConfirming] = useState(false);
  const reveal = () => run(() => request('highlight:reveal', { id }));

  return (
    <article class="card" style={{ borderLeftColor: COLOR_HEX[color] }}>
      <blockquote class="card-quote">{text}</blockquote>
      {note && <NoteBody note={note} />}
      {tags.length > 0 && (
        <div class="card-tags">
          {tags.map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
        </div>
      )}
      <footer class="card-footer">
        <time dateTime={new Date(createdAt).toISOString()}>{formatDateTime(createdAt)}</time>
        <button type="button" title={t('panel.goToSource')} aria-label={t('panel.goToSource')} onClick={reveal}>
          <Icon name="link" />
        </button>
        {confirming ? (
          <button
            type="button"
            class="danger"
            ref={(button) => button?.focus()}
            onBlur={() => setConfirming(false)}
            onClick={() => run(() => request('highlight:delete', { id }))}
          >
            {t('common.confirmDelete')}
          </button>
        ) : (
          <button type="button" title={t('common.delete')} aria-label={t('common.delete')} onClick={() => setConfirming(true)}>
            <Icon name="trash" />
          </button>
        )}
      </footer>
    </article>
  );
}
