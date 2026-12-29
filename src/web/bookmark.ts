/** What the bookmark hands over: a product page's title, heading, link and text. */
export type Sent = { title: string; url: string; text: string };

/**
 * The code behind the "Send to floor plan" bookmark. It runs on the store's
 * page only when clicked, and copies that page's text, including specs that
 * are folded away. Long paragraphs such as reviews are left out.
 */
export function bookmark(origin: string): string {
  const code = `(()=>{const o=[],w=document.createTreeWalker(document.body,4);let n;while(n=w.nextNode()){const p=n.parentElement;` +
    `if(!p||/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName))continue;const t=n.data.replace(/\\s+/g,' ').trim();if(!t||t.length>300)continue;` +
    `o.push(/^inline/.test(getComputedStyle(p).display)?' ':'\\n',t)}const h=document.querySelector('h1');` +
    `const d={title:(h&&h.textContent.trim())||document.title,url:location.href,text:o.join('').slice(0,60000)};` +
    `const u=${JSON.stringify(origin)}+'/#import='+encodeURIComponent(JSON.stringify(d));if(!window.open(u,'_blank'))location.href=u})()`;
  return `javascript:${encodeURIComponent(code)}`;
}

/** Takes a page out of the address, if the bookmark put one there. */
export function takeSent(): Sent | null {
  if (!location.hash.startsWith("#import=")) return null;
  const raw = location.hash.slice("#import=".length);
  history.replaceState(null, "", location.pathname);
  try {
    const d = JSON.parse(decodeURIComponent(raw)) as Record<string, unknown>;
    const s = (k: string, max: number) => (typeof d[k] === "string" ? d[k].slice(0, max) : "");
    const url = s("url", 4000);
    return { title: s("title", 300), url: /^https:\/\//i.test(url) ? url : "", text: s("text", 60_000) };
  } catch {
    return null;
  }
}
