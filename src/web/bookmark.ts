import { modelLink } from "../core/model.ts";
import type { PhotoLink } from "../core/photos.ts";

/** What the bookmark hands over: a product page's title, link, text and links to its larger pictures. */
export type Sent = { title: string; url: string; text: string; photos: PhotoLink[]; model: string | null };

/**
 * The code behind the "Send to floor plan" bookmark. It runs on the store's
 * page only when clicked, and copies that page's text, including specs that
 * are folded away. Long paragraphs such as reviews are left out.
 */
export function bookmark(origin: string): string {
  const code = `(()=>{const o=[],w=document.createTreeWalker(document.body,4);let n;while(n=w.nextNode()){const p=n.parentElement;` +
    `if(!p||/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName))continue;const t=n.data.replace(/\\s+/g,' ').trim();if(!t||t.length>300)continue;` +
    `o.push(/^inline/.test(getComputedStyle(p).display)?' ':'\\n',t)}const h=document.querySelector('h1');` +
    `const q=[],v=(u,a,c,m)=>{if(/^http/.test(u||'')&&u.length<600&&q.length<14&&!q.some(x=>x[0]===u))q.push([u,(a||'').slice(0,120),c,m])};` +
    `const g=document.querySelector('meta[property="og:image"]');if(g)v(g.content,'','',1);` +
    `for(const i of document.images){if(i.naturalWidth<280)continue;let c='',e=i;for(let k=0;e&&e!==document.body&&k<7;k++,e=e.parentElement)c+=' '+e.tagName+' '+(e.getAttribute('class')||'')+' '+e.id;v(i.currentSrc||i.src,i.alt,c.slice(0,200),0)}` +
    `const l=document.documentElement.innerHTML.replace(/\\\\\\//g,'/').match(/["'](https?:)?\\/\\/[^"'\\s<>\\\\]{1,900}?\\.glb[^"'\\s<>\\\\]{0,600}["']/i);` +
    `const d={photos:q,model:l?l[0]:'',title:(h&&h.textContent.trim())||document.title,url:location.href,text:o.join('').slice(0,60000)};` +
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
    const photos = (Array.isArray(d.photos) ? d.photos.slice(0, 20) : []).flatMap((p): PhotoLink[] =>
      Array.isArray(p) && typeof p[0] === "string" ? [{ url: p[0], alt: String(p[1] ?? ""), around: String(p[2] ?? "").toLowerCase(), main: !!p[3] }] : []);
    return { photos, model: modelLink(` ${s("model", 1600)} `, url || "https://store.example"), title: s("title", 300), url: /^https:\/\//i.test(url) ? url : "", text: s("text", 60_000) };
  } catch {
    return null;
  }
}
