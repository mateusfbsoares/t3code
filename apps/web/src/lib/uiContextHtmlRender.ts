import { useEffect, useState } from "react";

/**
 * Bridges pointer movement and clicks from sandboxed `html_render` iframes to the host
 * UI context tracker via `postMessage`, keeping the opaque-origin sandbox intact.
 */
export const HTML_RENDER_POINTER_METHOD = "t3-patches/ui-context/pointer";
export const HTML_RENDER_RECORDING_METHOD = "t3-patches/ui-context/recording";

export interface HtmlRenderPointerElement {
  /** Stable element identity without coordinates, used for hover-trail grouping. */
  readonly label: string;
  /** Optional enclosing context such as a figcaption or card heading. */
  readonly context?: string;
  /** Pointer CSS px relative to the element's bounding box top-left. */
  readonly x: number;
  readonly y: number;
  /** Element bounding box in CSS px. */
  readonly width: number;
  readonly height: number;
  /** Natural image dimensions for `<img>` elements. */
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  /** Pointer position in natural image pixels (accounting for `object-fit`). */
  readonly naturalX?: number;
  readonly naturalY?: number;
  /** Pointer position in SVG user-space coordinates when inside an `<svg>` with a viewBox. */
  readonly svgX?: number;
  readonly svgY?: number;
  readonly svgWidth?: number;
  readonly svgHeight?: number;
}

export interface HtmlRenderPointerPayload {
  readonly kind: "move" | "click";
  /** Pointer CSS px relative to the iframe viewport top-left. */
  readonly x: number;
  readonly y: number;
  /** Iframe viewport dimensions in CSS px. */
  readonly width: number;
  readonly height: number;
  readonly pressed: boolean;
  readonly element: HtmlRenderPointerElement | null;
}

export interface HtmlRenderPointerSpot {
  readonly title: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly element: HtmlRenderPointerElement | null;
}

/**
 * Self-contained script injected into fetched `html_render` documents before loading them
 * in a sandboxed `blob:` iframe. Runs purely inside the opaque-origin frame and forwards
 * throttled pointer samples and clicks via `window.parent.postMessage`.
 */
export const HTML_RENDER_POINTER_BRIDGE_SCRIPT = `(function(){
if(window.parent===window||window.__t3UiContextPointerBridge)return;
window.__t3UiContextPointerBridge=true;
var METHOD=${JSON.stringify(HTML_RENDER_POINTER_METHOD)};
var THROTTLE_MS=30;
var lastMove=0;
var active=false;
window.addEventListener("message",function(event){
  if(event.source!==window.parent)return;
  var data=event.data;
  if(data&&data.method===${JSON.stringify(HTML_RENDER_RECORDING_METHOD)})active=data.active===true;
});
function clean(v,max){
  if(!v)return"";
  var s=String(v).replace(/\\s+/g," ").trim();
  return s.length<=max?s:s.slice(0,Math.max(0,max-1)).trimEnd()+"\\u2026";
}
function shortClass(el){
  var raw=typeof el.className==="string"?el.className:(el.getAttribute&&el.getAttribute("class"))||"";
  if(!raw)return"";
  var parts=raw.trim().split(/\\s+/).filter(function(c){
    return c&&c.length<=28&&!/^(?:[a-z]+:)?(?:w|h|p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|flex|grid|block|inline|relative|absolute|fixed|inset|top|left|right|bottom|text|bg|border|rounded|shadow|items|justify|overflow|transition|duration|opacity|z|cursor|select|pointer|size)-/.test(c);
  });
  return parts.slice(0,2).join(".");
}
function svgTitle(el){
  if(!el||!el.children)return"";
  for(var i=0;i<el.children.length;i++){
    if(el.children[i].tagName&&el.children[i].tagName.toLowerCase()==="title"){
      return clean(el.children[i].textContent,60);
    }
  }
  return"";
}
function attrLabel(el){
  return clean(
    el.getAttribute("aria-label")||
    el.getAttribute("alt")||
    el.getAttribute("title")||
    el.getAttribute("data-label")||
    el.getAttribute("data-name")||
    el.getAttribute("data-testid")||
    svgTitle(el),
    70
  );
}
function tagWithId(el){
  var tag=el.tagName.toLowerCase();
  var id=clean(el.getAttribute("id"),32);
  if(id)return tag+"#"+id;
  var cls=shortClass(el);
  return cls?tag+"."+cls:tag;
}
function findContext(el,ownLabel){
  var fig=el.closest&&el.closest("figure");
  if(fig){
    var cap=fig.querySelector("figcaption");
    var t=cap?clean(cap.textContent,60):"";
    if(t&&t!==ownLabel)return t;
  }
  var card=el.closest&&el.closest("section,article,[data-card],[data-section],[class*='card']");
  if(card&&card!==el){
    var h=card.querySelector("h1,h2,h3,h4,figcaption,legend,[data-title]");
    var ht=h?clean(h.textContent,60):"";
    if(ht&&ht!==ownLabel)return ht;
  }
  return"";
}
function imgNaturalCoords(img,clientX,clientY,rect){
  var nw=img.naturalWidth,nh=img.naturalHeight;
  if(!(nw>0&&nh>0&&rect.width>0&&rect.height>0))return null;
  var fit=(getComputedStyle(img).objectFit||"fill").toLowerCase();
  var bx=0,by=0,bw=rect.width,bh=rect.height;
  if(fit==="contain"||(fit==="scale-down"&&(nw>rect.width||nh>rect.height))){
    var sc=Math.min(rect.width/nw,rect.height/nh);
    bw=nw*sc;bh=nh*sc;bx=(rect.width-bw)/2;by=(rect.height-bh)/2;
  }else if(fit==="cover"){
    var sc2=Math.max(rect.width/nw,rect.height/nh);
    bw=nw*sc2;bh=nh*sc2;bx=(rect.width-bw)/2;by=(rect.height-bh)/2;
  }else if(fit==="none"||fit==="scale-down"){
    bw=nw;bh=nh;bx=(rect.width-bw)/2;by=(rect.height-bh)/2;
  }
  if(!(bw>0&&bh>0))return null;
  var nx=Math.round(((clientX-rect.left-bx)/bw)*nw);
  var ny=Math.round(((clientY-rect.top-by)/bh)*nh);
  if(nx<0||nx>nw||ny<0||ny>nh)return{naturalWidth:nw,naturalHeight:nh};
  return{naturalWidth:nw,naturalHeight:nh,naturalX:nx,naturalY:ny};
}
function svgViewBoxCoords(svg,clientX,clientY,rect){
  var vb=svg.viewBox&&svg.viewBox.baseVal;
  if(!(vb&&vb.width>0&&vb.height>0))return null;
  try{
    var ctm=svg.getScreenCTM&&svg.getScreenCTM();
    if(ctm){
      var inv=ctm.inverse();
      var pt=typeof DOMPoint==="function"
        ?new DOMPoint(clientX,clientY).matrixTransform(inv)
        :(function(){var p=svg.createSVGPoint();p.x=clientX;p.y=clientY;return p.matrixTransform(inv);})();
      return{svgX:Math.round(pt.x),svgY:Math.round(pt.y),svgWidth:Math.round(vb.width),svgHeight:Math.round(vb.height)};
    }
  }catch(_){}
  if(!(rect.width>0&&rect.height>0))return null;
  return{
    svgX:Math.round(vb.x+((clientX-rect.left)/rect.width)*vb.width),
    svgY:Math.round(vb.y+((clientY-rect.top)/rect.height)*vb.height),
    svgWidth:Math.round(vb.width),
    svgHeight:Math.round(vb.height)
  };
}
function describeElement(raw,clientX,clientY){
  if(!raw||raw.nodeType!==1)return null;
  var tag=raw.tagName.toLowerCase();
  if(tag==="html"||tag==="body")return null;
  var svgRoot=raw.closest&&raw.closest("svg");
  if(svgRoot){
    var svgRect=svgRoot.getBoundingClientRect();
    if(!(svgRect.width>0&&svgRect.height>0))return null;
    var rootAttr=attrLabel(svgRoot);
    var rootPart=rootAttr?(tagWithId(svgRoot)+' "'+rootAttr+'"'):tagWithId(svgRoot);
    var sub=raw===svgRoot?null:raw;
    var subPart="";
    if(sub){
      var named=sub.closest&&sub.closest("[id],[aria-label],[data-label],[data-name],[data-testid],text,tspan");
      var pick=(named&&svgRoot.contains(named)&&named!==svgRoot)?named:sub;
      var pickAttr=attrLabel(pick)||(pick.tagName.toLowerCase()==="text"||pick.tagName.toLowerCase()==="tspan"?clean(pick.textContent,50):"");
      subPart=pickAttr?(tagWithId(pick)+' "'+pickAttr+'"'):tagWithId(pick);
    }
    var label=subPart?(rootPart+" > "+subPart):rootPart;
    var out={
      label:label,
      x:Math.round(clientX-svgRect.left),
      y:Math.round(clientY-svgRect.top),
      width:Math.round(svgRect.width),
      height:Math.round(svgRect.height)
    };
    var ctx=findContext(svgRoot,rootAttr);
    if(ctx)out.context=ctx;
    var vb=svgViewBoxCoords(svgRoot,clientX,clientY,svgRect);
    if(vb){out.svgX=vb.svgX;out.svgY=vb.svgY;out.svgWidth=vb.svgWidth;out.svgHeight=vb.svgHeight;}
    return out;
  }
  var media=(tag==="img"||tag==="canvas"||tag==="video")?raw:(tag==="picture"?(raw.querySelector("img")||raw):null);
  if(media){
    var mRect=media.getBoundingClientRect();
    if(!(mRect.width>0&&mRect.height>0))return null;
    var mAttr=attrLabel(media);
    if(!mAttr&&media.tagName.toLowerCase()==="img"){
      var src=media.getAttribute("src")||"";
      if(src&&!/^data:/i.test(src)){
        var seg=src.split(/[?#]/)[0].split("/").pop();
        mAttr=clean(seg,60);
      }
    }
    var mLabel=mAttr?(tagWithId(media)+' "'+mAttr+'"'):tagWithId(media);
    var mOut={
      label:mLabel,
      x:Math.round(clientX-mRect.left),
      y:Math.round(clientY-mRect.top),
      width:Math.round(mRect.width),
      height:Math.round(mRect.height)
    };
    var mCtx=findContext(media,mAttr);
    if(mCtx)mOut.context=mCtx;
    if(media.tagName.toLowerCase()==="img"){
      var nat=imgNaturalCoords(media,clientX,clientY,mRect);
      if(nat){
        mOut.naturalWidth=nat.naturalWidth;mOut.naturalHeight=nat.naturalHeight;
        if(typeof nat.naturalX==="number"){mOut.naturalX=nat.naturalX;mOut.naturalY=nat.naturalY;}
      }
    }
    return mOut;
  }
  var target=(raw.closest&&raw.closest("button,a,input,select,textarea,label,[role='button'],[role='tab'],h1,h2,h3,h4,figcaption,th,td,li,[data-testid],[data-label],[data-name],[aria-label]"))||raw;
  var tTag=target.tagName.toLowerCase();
  if(tTag==="html"||tTag==="body")return null;
  var tRect=target.getBoundingClientRect();
  if(!(tRect.width>0&&tRect.height>0))return null;
  var text=attrLabel(target)||clean(target.innerText||target.textContent,70);
  if(!text&&!target.getAttribute("id")&&!shortClass(target)&&(tTag==="div"||tTag==="span"))return null;
  var tLabel=text?(tagWithId(target)+' "'+text+'"'):tagWithId(target);
  var tOut={
    label:tLabel,
    x:Math.round(clientX-tRect.left),
    y:Math.round(clientY-tRect.top),
    width:Math.round(tRect.width),
    height:Math.round(tRect.height)
  };
  var tCtx=findContext(target,text);
  if(tCtx)tOut.context=tCtx;
  return tOut;
}
function send(kind,event){
  try{
    var x=Math.round(event.clientX),y=Math.round(event.clientY);
    var raw=document.elementFromPoint(event.clientX,event.clientY)||event.target;
    window.parent.postMessage({
      jsonrpc:"2.0",
      method:METHOD,
      params:{
        kind:kind,
        x:x,
        y:y,
        width:Math.round(window.innerWidth||0),
        height:Math.round(window.innerHeight||0),
        pressed:kind==="move"?event.buttons!==0:true,
        element:describeElement(raw,event.clientX,event.clientY)
      }
    },"*");
  }catch(_){}
}
document.addEventListener("pointermove",function(e){
  if(!active)return;
  var now=Date.now();
  if(now-lastMove<THROTTLE_MS)return;
  lastMove=now;
  send("move",e);
},{capture:true,passive:true});
document.addEventListener("click",function(e){
  if(active)send("click",e);
},{capture:true});
})();`;

export function injectHtmlRenderPointerBridge(html: string): string {
  return `${html}<script>${HTML_RENDER_POINTER_BRIDGE_SCRIPT}</script>`;
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readShortString(value: unknown, maxChars: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  return trimmed.length <= maxChars ? trimmed : `${trimmed.slice(0, maxChars - 1).trimEnd()}…`;
}

function readPointerElement(value: unknown): HtmlRenderPointerElement | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;
  const label = readShortString(raw.label, 140);
  const x = readFiniteNumber(raw.x);
  const y = readFiniteNumber(raw.y);
  const width = readFiniteNumber(raw.width);
  const height = readFiniteNumber(raw.height);
  if (!label || x === undefined || y === undefined || width === undefined || height === undefined) {
    return null;
  }
  const context = readShortString(raw.context, 70);
  const naturalWidth = readFiniteNumber(raw.naturalWidth);
  const naturalHeight = readFiniteNumber(raw.naturalHeight);
  const naturalX = readFiniteNumber(raw.naturalX);
  const naturalY = readFiniteNumber(raw.naturalY);
  const svgX = readFiniteNumber(raw.svgX);
  const svgY = readFiniteNumber(raw.svgY);
  const svgWidth = readFiniteNumber(raw.svgWidth);
  const svgHeight = readFiniteNumber(raw.svgHeight);
  return {
    label,
    x,
    y,
    width,
    height,
    ...(context ? { context } : {}),
    ...(naturalWidth !== undefined &&
    naturalWidth > 0 &&
    naturalHeight !== undefined &&
    naturalHeight > 0
      ? {
          naturalWidth,
          naturalHeight,
          ...(naturalX !== undefined && naturalY !== undefined ? { naturalX, naturalY } : {}),
        }
      : {}),
    ...(svgWidth !== undefined &&
    svgWidth > 0 &&
    svgHeight !== undefined &&
    svgHeight > 0 &&
    svgX !== undefined &&
    svgY !== undefined
      ? { svgX, svgY, svgWidth, svgHeight }
      : {}),
  };
}

export function readHtmlRenderPointerEvent(data: unknown): HtmlRenderPointerPayload | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { jsonrpc, method, params } = data as Record<string, unknown>;
  if (jsonrpc !== "2.0" || method !== HTML_RENDER_POINTER_METHOD) return undefined;
  if (typeof params !== "object" || params === null) return undefined;
  const raw = params as Record<string, unknown>;
  const kind = raw.kind === "move" || raw.kind === "click" ? raw.kind : undefined;
  const x = readFiniteNumber(raw.x);
  const y = readFiniteNumber(raw.y);
  const width = readFiniteNumber(raw.width);
  const height = readFiniteNumber(raw.height);
  if (!kind || x === undefined || y === undefined || width === undefined || height === undefined) {
    return undefined;
  }
  return {
    kind,
    x,
    y,
    width,
    height,
    pressed: raw.pressed === true,
    element: readPointerElement(raw.element),
  };
}

function pct(value: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.round((value / total) * 100);
}

/** Stable element identity for hover-trail grouping (without live coordinates). */
export function describeHtmlRenderTarget(spot: HtmlRenderPointerSpot): {
  readonly summary: string;
  readonly key: string;
} {
  const title = readShortString(spot.title, 60) ?? "HTML";
  const prefix = `[html-render "${title}"]`;
  if (!spot.element) {
    return { summary: prefix, key: `html-render|${title}|` };
  }
  const ctx = spot.element.context ? ` (in "${spot.element.context}")` : "";
  return {
    summary: `${prefix} ${spot.element.label}${ctx}`,
    key: `html-render|${title}|${spot.element.label}`,
  };
}

/** Concise spot details relative to the preview frame and hovered element/image/SVG. */
export function formatHtmlRenderSpot(spot: HtmlRenderPointerSpot): string {
  const parts: string[] = [];
  if (spot.width > 0 && spot.height > 0) {
    parts.push(
      `frame ${Math.round(spot.x)},${Math.round(spot.y)} (${pct(spot.x, spot.width)}%,${pct(spot.y, spot.height)}%)`,
    );
  }
  const el = spot.element;
  if (el && el.width > 0 && el.height > 0) {
    parts.push(`el ${pct(el.x, el.width)}%,${pct(el.y, el.height)}%`);
    if (
      el.naturalWidth !== undefined &&
      el.naturalHeight !== undefined &&
      el.naturalX !== undefined &&
      el.naturalY !== undefined
    ) {
      parts.push(`img ${el.naturalX},${el.naturalY} of ${el.naturalWidth}x${el.naturalHeight}px`);
    } else if (
      el.svgWidth !== undefined &&
      el.svgHeight !== undefined &&
      el.svgX !== undefined &&
      el.svgY !== undefined
    ) {
      parts.push(`svg ${el.svgX},${el.svgY} of ${el.svgWidth}x${el.svgHeight}`);
    }
  }
  return parts.join("; ");
}

/**
 * Fetches an `html_render` document, appends the pointer bridge script, and serves it from a
 * same-session `blob:` URL (preserving `#hash` parameters and the opaque-origin sandbox).
 * Falls back to `rawSrc` if fetching fails or returns non-HTML.
 */
export function useHtmlRenderPointerBridgeSrc(rawSrc: string): string | null {
  const [resolved, setResolved] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches the HTML render document to inject the pointer bridge and revokes the blob URL on unmount
  useEffect(() => {
    const hashIndex = rawSrc.indexOf("#");
    const baseUrl = hashIndex >= 0 ? rawSrc.slice(0, hashIndex) : rawSrc;
    const hash = hashIndex >= 0 ? rawSrc.slice(hashIndex) : "";
    const controller = new AbortController();
    let revokeUrl: string | null = null;
    let disposed = false;

    void fetch(baseUrl, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        if (contentType && !contentType.includes("text/html") && !contentType.includes("xhtml")) {
          throw new Error(`Unsupported content-type: ${contentType}`);
        }
        const html = await response.text();
        if (disposed) return;
        const injected = injectHtmlRenderPointerBridge(html);
        revokeUrl = URL.createObjectURL(new Blob([injected], { type: "text/html" }));
        setResolved(`${revokeUrl}${hash}`);
      })
      .catch(() => {
        if (!disposed) setResolved(rawSrc);
      });

    return () => {
      disposed = true;
      controller.abort();
      if (revokeUrl) URL.revokeObjectURL(revokeUrl);
    };
  }, [rawSrc]);

  return resolved;
}
