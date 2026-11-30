import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';

const DISMISSED_KEY = 'sideHintDismissed';

/**
 * The panel is meant to be on the left, but only the user can move it: extensions can read
 * the side (Chrome 140+) and cannot change it. This points to the setting while it is on
 * the right.
 */
export function SideHint() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!chrome.sidePanel.getLayout) return;
    const update = async () => {
      const [{ side }, stored] = await Promise.all([
        chrome.sidePanel.getLayout(),
        chrome.storage.local.get(DISMISSED_KEY),
      ]);
      setVisible(side === 'right' && !stored[DISMISSED_KEY]);
    };
    // Chrome has no event for this, so check again when the user may be back from settings.
    const check = () => void update().catch(console.error);
    check();
    window.addEventListener('focus', check);
    window.addEventListener('resize', check);
    chrome.tabs.onActivated.addListener(check);
    return () => {
      window.removeEventListener('focus', check);
      window.removeEventListener('resize', check);
      chrome.tabs.onActivated.removeListener(check);
    };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    void chrome.storage.local.set({ [DISMISSED_KEY]: true });
  };
  return (
    <div class="notice info side-hint">
      <span>想把面板放到左边？在设置中找到“侧边栏位置”，把“Chrome 面板”改为“向左”。</span>
      <button
        type="button"
        class="side-hint-open"
        onClick={() => void chrome.tabs.create({ url: 'chrome://settings/appearance' })}
      >
        去设置
      </button>
      <button type="button" aria-label="不再提示" title="不再提示" onClick={dismiss}>
        <Icon name="close" />
      </button>
    </div>
  );
}
