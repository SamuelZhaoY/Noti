import { beforeEach, expect, test } from 'vitest';
import { buildTextModel, describeRange, isIntact, resolveAnchor } from '../../src/content/anchor';

const set = (html: string) => {
  document.body.innerHTML = html;
};
const model = () => buildTextModel(document.body);
const textOf = (ranges: Range[] | null) => ranges && ranges.map(String).join('|');

/** Selects from the first occurrence of `from` to the end of the first occurrence of `to`. */
function select(from: string, to = from): Range {
  const range = document.createRange();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let started = false;
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (!started && node.data.includes(from)) {
      range.setStart(node, node.data.indexOf(from));
      started = true;
    }
    if (started && node.data.includes(to)) {
      range.setEnd(node, node.data.indexOf(to) + to.length);
      return range;
    }
  }
  throw new Error('text not found');
}

beforeEach(() => set(''));

test('restores a selection that spans several elements', () => {
  set('<p>One <b>two</b> three</p>\n  <p>four five</p>');
  const anchor = describeRange(model(), select('two', 'four'))!;
  expect(anchor.exact).toBe('twothreefour');
  expect(textOf(resolveAnchor(model(), anchor))).toBe('two|three|four');
});

test('ignores whitespace and invisible character changes', () => {
  set('<p>Hello brave new world</p>');
  const anchor = describeRange(model(), select('brave new'))!;
  set('<div>Hello\n   bra­ve​</div><div>\tnew world</div>');
  expect(textOf(resolveAnchor(model(), anchor))).toBe('bra­ve|new');
});

test('uses the context to choose between repeated texts', () => {
  set('<p>alpha alpha says target now</p><p>beta beta says target later</p>');
  const range = document.createRange();
  const second = document.querySelectorAll('p')[1].firstChild as Text;
  range.setStart(second, second.data.indexOf('target'));
  range.setEnd(second, second.data.indexOf('target') + 6);
  const anchor = describeRange(model(), range)!;

  set('<h1>A new heading</h1><p>alpha alpha says target now</p><p>beta beta says target later</p>');
  const [found] = resolveAnchor(model(), anchor)!;
  expect(found.startContainer.textContent).toContain('beta');
});

test('does not guess where a short text was if its context is gone', () => {
  set('<p>Some sentence with the word cat inside it.</p>');
  const anchor = describeRange(model(), select('cat'))!;
  set('<p>Entirely different: concatenate!</p>');
  expect(resolveAnchor(model(), anchor)).toBeNull();
});

test('finds a long text even if everything around it changed', () => {
  const quote = 'a long and quite distinctive sentence';
  set(`<p>before ${quote} after</p>`);
  const anchor = describeRange(model(), select(quote))!;
  set(`<p>XXXX</p><p>${quote}</p>`);
  expect(textOf(resolveAnchor(model(), anchor))).toBe(quote);
});

test('skips scripts, styles and form fields', () => {
  set('<p>a</p><script>var x</script><style>p{}</style><textarea>t</textarea><p>b</p>');
  expect(model().text).toBe('ab');
});

test('handles ranges whose ends are elements', () => {
  set('<p id="a">first</p><p id="b">second</p>');
  const range = document.createRange();
  range.setStart(document.getElementById('a')!, 0);
  range.setEnd(document.getElementById('b')!, 0); // What a triple click produces.
  expect(describeRange(model(), range)!.exact).toBe('first');
});

test('returns null for a range without text', () => {
  set('<p>a</p><img><p>b</p>');
  const range = document.createRange();
  range.selectNode(document.querySelector('img')!);
  expect(describeRange(model(), range)).toBeNull();
});

test('notices when the page replaces highlighted text', () => {
  set('<p>Hello world</p>');
  const anchor = describeRange(model(), select('world'))!;
  const ranges = resolveAnchor(model(), anchor)!;
  expect(isIntact(ranges, anchor)).toBe(true);
  set('<p>Hello world</p>');
  expect(isIntact(ranges, anchor)).toBe(false);
});
