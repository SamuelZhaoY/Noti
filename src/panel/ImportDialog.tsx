import { useEffect, useRef, useState } from 'preact/hooks';
import type { Snapshot } from '../db/store';

interface Props {
  incoming: Snapshot;
  localCount: number;
  onMerge: () => void;
  onReplace: () => void;
  onCancel: () => void;
}

export function ImportDialog({ incoming, localCount, onMerge, onReplace, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog ref={ref} onClose={onCancel}>
      <h2>导入数据</h2>
      <p>
        文件中有 {incoming.pages.length} 个页面、{incoming.highlights.length} 条笔记。
      </p>
      <button type="button" class="choice primary" onClick={onMerge}>
        <strong>合并（推荐）</strong>
        <span>用于跨设备同步。同一条笔记保留最新的修改，删除操作也会同步。</span>
      </button>
      {confirming ? (
        <button type="button" class="choice danger" onClick={onReplace}>
          <strong>确认覆盖</strong>
          <span>本机现有的 {localCount} 条笔记会被清除，且无法恢复。</span>
        </button>
      ) : (
        <button type="button" class="choice" onClick={() => setConfirming(true)}>
          <strong>覆盖本机数据</strong>
          <span>用于恢复备份。本机数据会完全替换成文件中的内容。</span>
        </button>
      )}
      <button type="button" class="cancel" onClick={onCancel}>
        取消
      </button>
    </dialog>
  );
}
