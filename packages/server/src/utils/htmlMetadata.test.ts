import { describe, expect, it } from 'vitest';
import { readHtmlMetadata } from './htmlMetadata.js';

describe('readHtmlMetadata', () => {
  it('reads the Open Graph tags and the title, entities decoded', () => {
    const { meta, title } = readHtmlMetadata(`<!doctype html><html><head>
      <title> Tom &amp; Jerry&#39;s </title>
      <meta property="og:title" content="A &quot;quoted&quot; title">
      <meta property='og:image' content='https://example.com/a.png?x=1&amp;y=2'/>
      <META NAME="Description" CONTENT="Plain description">
    </head><body>hi</body></html>`);
    expect(title).toBe("Tom & Jerry's");
    expect(meta.get('og:title')).toBe('A "quoted" title');
    expect(meta.get('og:image')).toBe('https://example.com/a.png?x=1&y=2');
    expect(meta.get('description')).toBe('Plain description');
  });

  it('keeps the first tag of each key', () => {
    const { meta } = readHtmlMetadata('<meta property="og:image" content="1"><meta property="og:image" content="2">');
    expect(meta.get('og:image')).toBe('1');
  });

  it('ignores the title of an inline SVG and any later title', () => {
    expect(readHtmlMetadata('<svg><title>Icon</title></svg><title>Page</title><title>Other</title>').title).toBe('Page');
  });

  it('ignores tags inside scripts, comments and the title itself', () => {
    const { meta, title } = readHtmlMetadata(
      '<script>"<meta property=og:title content=script>"</script><!-- <meta property="og:title" content="comment"> --><title>a <b> c</title>',
    );
    expect(meta.size).toBe(0);
    expect(title).toBe('a <b> c');
  });

  it('returns what it read from a page cut mid-tag', () => {
    const { meta, title } = readHtmlMetadata('<title>Cut</title><meta property="og:title" content="ok"><meta property="og:im');
    expect(title).toBe('Cut');
    expect([...meta]).toEqual([['og:title', 'ok']]);
  });

  it('returns nothing for a page without metadata', () => {
    expect(readHtmlMetadata('')).toEqual({ meta: new Map(), title: '' });
  });

  it('reads a page nested as deep as the limit', () => {
    const { title } = readHtmlMetadata(`${'<div>'.repeat(511)}<title>Deep</title>`);
    expect(title).toBe('Deep');
  });

  it('stops at the depth limit and keeps what it read before', () => {
    // Without the limit, this page holds the event loop for seconds.
    const { meta, title } = readHtmlMetadata(
      `<title>Top</title><meta property="og:title" content="ok">${'<b>'.repeat(170_000)}<meta name="late" content="no">`,
    );
    expect(title).toBe('Top');
    expect([...meta]).toEqual([['og:title', 'ok']]);
  });

  it('does not count closed, void or implicitly closed elements as nesting', () => {
    const body = '<div><br><img src="a"><p>one<p>two</div><ul><li>a<li>b</ul>'.repeat(2_000);
    expect(readHtmlMetadata(`${body}<title>End</title>`).title).toBe('End');
  });
});
