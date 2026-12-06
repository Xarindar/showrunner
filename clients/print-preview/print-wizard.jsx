'use client';
/* eslint-disable @next/next/no-img-element -- Shared with Vite; all images are already-generated, authorized previews. */

import { useEffect, useId, useRef, useState } from 'react';
import { PRINT_PRODUCTS, printDimensions, printFinishLabel, printMoney, printProduct } from './catalog';
import framedThumbnail from './materials/framed-product.webp';
import photoThumbnail from './materials/photo-product.webp';
import blackFrame from './materials/black-rim.webp';
import walnutFrame from './materials/walnut-rim.webp';
import lustre from './materials/lustre.webp';
import matte from './materials/matte.webp';
import pearl from './materials/pearl.webp';
import smoothMatte from './materials/smooth-matte.webp';
import photoRagMatte from './materials/photo-rag-matte.webp';
import aquarelleRag from './materials/aquarelle-rag.webp';
import torchon from './materials/torchon.webp';
import photoRagBaryta from './materials/photo-rag-baryta.webp';
import photoRagMatteBaryta from './materials/photo-rag-matte-baryta.webp';
import photoRagMetallic from './materials/photo-rag-metallic.webp';
import linen from './materials/linen.webp';
import pebble from './materials/pebble.webp';
import embassy from './materials/embassy.webp';
import canvas from './materials/canvas.webp';
import metal from './materials/metal.webp';
import fineArt from './materials/fine-art.webp';
import wood from './materials/wood.webp';
import maple from './materials/maple-grain.webp';
import cotton from './materials/matte-paper.webp';
import aluminum from './materials/aluminum-edge.webp';
import './print-wizard.css';

const blackScene = { asset: blackFrame, slice: '98 96 94 96', caption: 'Black and gold frame' };
const walnutScene = { asset: walnutFrame, slice: '40', caption: 'Walnut frame' };
const thumbnails = { 'photo-print': photoThumbnail, 'photographic-print': photoThumbnail, 'framed-print': framedThumbnail,
  'canvas-wrap': canvas, 'gallery-wrap': canvas, 'metal-print': metal, 'fine-art-print': fineArt, 'wood-print': wood };
const paperSamples = new Map([
  ['lustre', ['Lustre', lustre, 'Light sheen with a soft surface texture.']],
  ['deep matte', ['Deep Matte', matte, 'Smooth, non-reflective surface.']],
  ['pearl', ['Pearl', pearl, 'Reflective surface with a pearlescent sheen.']],
  ['smooth matte', ['Smooth Matte', smoothMatte, 'Smooth, matte cotton paper.']],
  ['photo rag matte', ['Photo Rag Matte', photoRagMatte, 'Smooth cotton paper with a matte finish.']],
  ['aquarelle rag', ['Aquarelle Rag', aquarelleRag, 'Matte cotton paper with a watercolor grain.']],
  ['torchon', ['Torchon', torchon, 'Matte paper with a coarse watercolor texture.']],
  ['photo rag baryta', ['Photo Rag Baryta', photoRagBaryta, 'Glossy finish with warm whites and deep blacks.']],
  ['photo rag matte baryta', ['Photo Rag Matte Baryta', photoRagMatteBaryta, 'Matte paper with a subtle sheen where ink is printed.']],
  ['photo rag metallic', ['Photo Rag Metallic', photoRagMetallic, 'Shimmering cotton paper with a glossy finish.']],
]);
const textureSamples = new Map([
  ['linen', ['Linen', linen, 'Fine crosshatching with a woven look.']],
  ['pebble', ['Pebble', pebble, 'An irregular, pebbled surface.']],
  ['embassy', ['Embassy', embassy, 'A combination of linen and pebble textures.']],
]);

function paperSample(productId, finish) {
  const product = productId.replace(/^whcc-/, '');
  const name = finish?.toLowerCase();
  if (product === 'photo-print' || product === 'photographic-print') return paperSamples.get(name === 'matte' ? 'deep matte' : name);
  if (product === 'fine-art-print') return paperSamples.get(name === 'matte' ? 'smooth matte' : name);
}

function decodePreview(url, cors = false) {
  const image = new Image();
  image.referrerPolicy = 'no-referrer';
  if (cors) image.crossOrigin = 'anonymous';
  image.src = url;
  return image.decode().then(() => image);
}

async function readProof(url, comparePaper) {
  if (!comparePaper) return { image: await decodePreview(url) };
  const image = await decodePreview(url, true).catch(() => decodePreview(url));
  if (!image.crossOrigin || !globalThis.crypto?.subtle) return { image };
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) return { image };
  try {
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels)).join(',');
    return { image, fingerprint: [canvas.width, canvas.height, hash].join(':') };
  } catch {
    return { image };
  }
}

function catalogRows(fields) {
  const rows = new Map();
  for (const field of fields) {
    if (field.key === 'moulding' || field.fixed || (field.key === 'dynamic_layout' && !field.values.length)) continue;
    // WHCC names mutually exclusive surface fields after the parent's option IDs.
    const slot = field.parent ? field.parent + ':selection' : field.key;
    if (!rows.has(slot) || field.values.length) rows.set(slot, field);
  }
  return [...rows];
}

const featuredSizes = ['5x7', '8x10', '11x14', '16x20'];

function CatalogControl({ field, id, value, onChange, busy, compare, paper, texture }) {
  const isSize = field.key === 'size';
  const isBorder = field.key === 'dynamic_borders';
  const label = isSize ? 'Size' : isBorder ? 'White border' : paper ? 'Paper' : texture ? 'Texture' : field.name;
  const disabled = busy || !field.values.length;
  if (isBorder) return <div className="print-wizard__border-option">
    <label htmlFor={id}>{label}</label>
    <input id={id} type="checkbox" checked={value === 'border'} disabled={disabled}
      onChange={event => onChange(event.target.checked ? 'border' : '')} />
  </div>;

  const values = paper ? [...field.values].sort((a, b) => comparePhotoFinishes(a.name, b.name)) : field.values;
  const sizes = isSize && featuredSizes.some(size => values.some(choice => choice.id === size)) ? featuredSizes : [];
  const selectValues = sizes.length ? values.filter(option => !sizes.includes(option.id)) : values;
  const optionLabel = option => paper ? printFinishLabel(option.name) : texture ? textureSamples.get(option.id)?.[0] || option.name : option.name;
  const usePaperButtons = paper && values.length > 1 && values.length <= 3;
  return <div className="print-wizard__catalog-field">
    <div className="print-wizard__field-heading">
      {usePaperButtons || sizes.length ? <span id={id + '-label'}>{label}</span> : <label htmlFor={id}>{label}</label>}
      {compare}
    </div>
    {sizes.length > 0 && <div className="print-wizard__choices print-wizard__size-buttons" role="group" aria-label="Popular sizes">
      {sizes.map(size => <button key={size} type="button" aria-pressed={size === value} disabled={busy || !values.some(choice => choice.id === size)}
        onClick={() => onChange(size)}>{size.replace('x', '×')}</button>)}
    </div>}
    {sizes.length > 0 && <label className="print-wizard__more-sizes-label" htmlFor={id}>More sizes</label>}
    {usePaperButtons ? <div className="print-wizard__choices print-wizard__paper-buttons" role="group" aria-labelledby={id + '-label'}>
      {values.map(option => <button type="button" key={option.id} aria-pressed={option.id === value} disabled={disabled}
        onClick={() => onChange(option.id)}>{optionLabel(option)}</button>)}
    </div> : <select id={id} aria-describedby={texture ? id + '-availability' : undefined}
      value={sizes.includes(value) ? '' : value} disabled={disabled || !selectValues.length || (field.required && values.length === 1 && Boolean(value))} onChange={event => onChange(event.target.value)}>
      {sizes.length > 0 ? <option value="" disabled>Choose a size</option> : (!field.required || !value) && <option value="">{!values.length
        ? 'Unavailable for these options'
        : field.required ? 'Choose an option' : texture ? 'No added texture' : 'None'}</option>}
      {selectValues.map(option => <option key={option.id} value={option.id}>{optionLabel(option)}</option>)}
    </select>}
    {texture && <small id={id + '-availability'} className="print-wizard__field-note">Only Available with Semi-Gloss paper</small>}
    {field.key === 'gallery_wrap_edge' && <small>Image Wrap carries part of the photo around the sides.</small>}
  </div>;
}

const photoFinishOrder = ['High Gloss', 'Semi-Gloss', 'Matte'];
function comparePhotoFinishes(a, b) {
  const left = photoFinishOrder.indexOf(printFinishLabel(a));
  const right = photoFinishOrder.indexOf(printFinishLabel(b));
  return left < 0 || right < 0 ? 0 : left - right;
}

function FinishComparison({ dialog, id, samples, selected, title, source }) {
  return <dialog ref={dialog} id={id} className="print-wizard__comparison" aria-labelledby={id + '-title'}>
    <header>
      <h3 id={id + '-title'}>{title}</h3>
      <form method="dialog"><button type="submit" autoFocus>Close</button></form>
    </header>
    <div className="print-wizard__comparison-grid">
      {samples.map(([name, image, description]) => <figure key={name}>
        <img src={image.src || image} alt="" width="420" height="315" loading="lazy" />
        <figcaption><strong>{printFinishLabel(name)}</strong>{selected?.[0] === name && <span className="print-wizard__comparison-selected">Selected</span>}
          <p>{description}</p></figcaption>
      </figure>)}
    </div>
    <a className="print-wizard__comparison-source" href={source} target="_blank" rel="noreferrer">More surface examples at WHCC</a>
  </dialog>;
}

const materialGuides = {
  'canvas-wrap': ['See canvas depth', 'gallery-wraps/#depth-options'],
  'gallery-wrap': ['See canvas depth', 'gallery-wraps/#depth-options'],
  'metal-print': ['See metal surfaces', 'metal-prints/#print-surfaces'],
  'wood-print': ['See maple wood surfaces', 'wood-prints/#print-surfaces'],
};

const materialMockups = {
  'metal-print': { label: 'Metal print', sample: aluminum },
  'fine-art-print': { label: 'Fine art paper', sample: cotton },
  'wood-print': { label: 'Maple wood print', sample: maple },
};

function productScene(product, finish) {
  if (product !== 'framed-print') return null;
  if (/walnut/i.test(finish)) return walnutScene;
  if (/black frame|black and gold/i.test(finish)) return blackScene;
  return null;
}

export function PrintMockup({ photo, product = 'photo-print', finish = '', miniature = false, view = 'room', canvasEdge, canvasLabels, canvasSource, onImageError }) {
  const scene = !miniature && view === 'room' && productScene(product.replace(/^whcc-/, ''), finish);
  const [aspectRatio, setAspectRatio] = useState(1);
  const previewWidth = `${88 * Math.min(1, aspectRatio)}%`;
  const image = <img onError={onImageError} onLoad={({ currentTarget }) => setAspectRatio(currentTarget.naturalWidth / currentTarget.naturalHeight)} src={photo.imageUrl} alt={miniature ? '' : photo.alt || photo.title} decoding="async" draggable={false} referrerPolicy="no-referrer" />;
  if (['photo-print', 'photographic-print'].includes(product.replace(/^whcc-/, ''))) {
    return <div data-product={product} data-view="product" className="print-mockup print-mockup--photograph">{image}</div>;
  }
  if (!miniature && view === 'room' && ['canvas-wrap', 'gallery-wrap'].includes(product.replace(/^whcc-/, ''))) {
    const size = canvasLabels?.find(label => label.key === 'size')?.value.match(/\d+(?:\.\d+)?/g)?.map(Number);
    const depth = canvasLabels?.find(label => label.key === 'depth')?.value.match(/^(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+))?/);
    const inches = depth && (Number(depth[1]) + (depth[2] ? Number(depth[2]) / Number(depth[3]) : 0));
    const width = size?.length === 2 && (aspectRatio >= 1 ? Math.max(...size) : Math.min(...size));
    const thickness = width && inches ? (100 * inches / width) + '%' : undefined;
    // WHCC includes a half-inch return behind each side. Both faces use
    // the same box and scale, offset by exactly one front width at the fold.
    const margin = inches + 0.5;
    const height = width && size[0] * size[1] / width;
    const naturalWrap = canvasEdge === 'no_edge' && canvasSource && width && inches;
    const wrapStyle = naturalWrap ? {
      '--wrap-x': (100 * margin / width) + '%',
      '--wrap-y': (100 * margin / height) + '%',
    } : {};
    return <div data-product={product} data-view="canvas" className="print-mockup print-mockup--canvas">
      <div className="print-mockup__canvas" data-edge={canvasEdge} style={{ width: previewWidth, '--canvas-depth': thickness, ...wrapStyle }}>
        {image}
        {naturalWrap && <div className="print-mockup__wrap-front" aria-hidden="true"><img src={canvasSource} alt="" referrerPolicy="no-referrer" /></div>}
        <span className={naturalWrap ? 'print-mockup__wrap-side' : undefined} aria-hidden="true">
          {(naturalWrap || !canvasEdge) && <img src={canvasSource || photo.imageUrl} alt="" referrerPolicy="no-referrer" />}
        </span>
      </div>
    </div>;
  }
  const material = materialMockups[product.replace(/^whcc-/, '')];
  if (material && !miniature && view === 'room') {
    const type = product.replace(/^whcc-/, '');
    return <div data-product={product} data-view={type} className={`print-mockup print-mockup--material print-mockup--${type}`}>
      <div className="print-mockup__surface" style={{ width: previewWidth, aspectRatio, '--sample': `url("${material.sample.src || material.sample}")` }}>{image}</div>
    </div>;
  }
  if (!scene) return <div data-product={product} data-view="product" className={`print-mockup print-mockup--crop ${miniature ? 'print-mockup--mini' : ''}`}>
    <div style={{ '--print-width': previewWidth, '--crop-ratio': aspectRatio }}>{image}</div>
  </div>;
  return <div data-product={product} data-view="room" className="print-mockup print-mockup--framed">
    <div className="print-mockup__rim" style={{ width: previewWidth, borderImageSource: `url("${scene.asset.src || scene.asset}")`, borderImageSlice: scene.slice }}>
      <div style={{ aspectRatio: aspectRatio }}>{image}</div>
    </div>
  </div>;
}

function FrameGallery({ frames, previews, selected, exampleSize, onChoose, query, setQuery, finish, setFinish }) {
  const matches = (frame, word) => frame.name.toLowerCase().includes(word.toLowerCase());
  const filters = ['Black', 'White', 'Gold', 'Silver', 'Walnut', 'Natural'].filter(color => frames.some(frame => matches(frame, color)));
  const visible = frames.filter(frame => (finish === 'All' || matches(frame, finish)) && matches(frame, query.trim()));
  return <div className="print-frames">
    <div className="print-frames__tools">
      <input type="search" aria-label="Search frames" placeholder="Search frames" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="print-frames__filters" role="group" aria-label="Frame finishes">
        {['All', ...filters].map(color => <button key={color} type="button" aria-pressed={finish === color} onClick={() => setFinish(color)}>{color}</button>)}
      </div>
    </div>
    <p role="status">{visible.length} {visible.length === 1 ? 'frame' : 'frames'}{exampleSize && ' · Shown at ' + exampleSize + ' in.'}</p>
    <div className="print-frames__grid">{visible.map((frame, index) => {
      const preview = previews?.[frame.id];
      return <button type="button" key={frame.id} aria-label={frame.name} aria-pressed={frame.id === selected} onClick={() => onChoose(frame.id)}>
        <span>{preview ? <img src={preview.imageUrl} alt="" loading={index < 4 ? 'eager' : 'lazy'} decoding="async" referrerPolicy="no-referrer" /> : 'Preview on selection'}</span>
        <strong>{frame.name}</strong>
      </button>;
    })}</div>
    {!visible.length && <button type="button" onClick={() => { setQuery(''); setFinish('All'); }}>Clear filters</button>}
  </div>;
}

/** Shared customer flow; studio authentication, quotes and persistence stay in Showrunner. */
export function PrintWizard({ photos, configureProduct, renderProduct, openEditor, rows = [], allowances = [], onAdd, onRemove, onSave, onReload, onExit, homeHref, cartHref, cartCount = 0, saving = false, error = '', notice = '', privateGallery = false, packageLabel = '' }) {
  const [step, setStep] = useState('photos');
  const [photoId, setPhotoId] = useState(null);
  const [optionId, setOptionId] = useState(null);
  const [productId, setProductId] = useState('photo-print');
  const [kind, setKind] = useState(allowances.length ? 'included' : 'extra');
  const [previewView, setPreviewView] = useState('room');
  const [openingEditor, setOpeningEditor] = useState(null);
  useEffect(() => {
    function restorePicker(event) {
      if (event.persisted) setOpeningEditor(null);
    }
    window.addEventListener('pageshow', restorePicker);
    return () => window.removeEventListener('pageshow', restorePicker);
  }, []);
  const [editorError, setEditorError] = useState(false);
  const heading = useRef(null);
  const comparisonDialog = useRef(null);
  const textureDialog = useRef(null);
  const fieldPrefix = useId();
  const comparisonId = fieldPrefix + '-comparison';
  const textureId = fieldPrefix + '-texture';
  const photo = photos.find(item => item.id === photoId);
  const products = [...new Map((photo?.options || []).map(printProduct).map(item => [item.id, item])).values()];
  const product = products.find(item => item.id === productId) || PRINT_PRODUCTS[0];
  const options = photo?.options.filter(option => printProduct(option).id === productId) || [];
  const baseOption = options.find(item => item.id === optionId) || options.find(item => item.dynamic) || options[0];
  const [choices, setChoices] = useState({});
  const [remote, setRemote] = useState(null);
  const [changed, setChanged] = useState('');
  const [retry, setRetry] = useState(0);
  const live = Boolean(baseOption?.dynamic && configureProduct);
  const requestKey = live && ['frames','configure','review'].includes(step) ? JSON.stringify([photoId, baseOption.id, choices, changed, retry]) : '';
  useEffect(() => {
    if (!requestKey) return;
    const [artwork, offer, selections, changedField] = JSON.parse(requestKey);
    const controller = new AbortController();
    configureProduct(artwork, offer, selections, controller.signal, changedField).then(data => {
      if (!controller.signal.aborted) setRemote({ key: requestKey, artwork, offer, data });
    }).catch(() => {
      if (!controller.signal.aborted) setRemote(previous => ({
        key: requestKey, artwork, offer, error: true,
        data: previous?.artwork === artwork && previous.offer === offer ? previous.data : null,
      }));
    });
    return () => controller.abort();
  }, [configureProduct, requestKey]);
  const config = live && remote?.artwork === photoId && remote?.offer === baseOption.id ? remote.data : null;
  const updating = live && remote?.key !== requestKey;
  const configError = live && remote?.key === requestKey && remote.error;
  const option = live ? config && { ...baseOption, ...config } : baseOption;
  const paperField = config?.fields.find(field => field.name.toLowerCase() === 'paper' && field.values.length);
  const textureField = config?.fields.find(field => field.key === 'texture');
  const paperId = paperField && (updating && changed === paperField.key ? choices[paperField.key] : paperField.value);
  const paperName = paperField?.values.find(value => value.id === paperId)?.name;
  const selectedPaper = live ? paperSamples.get(paperName?.toLowerCase()) : paperSample(productId, option?.finish);
  const confirmedPaper = live ? paperSamples.get(paperField?.values.find(value => value.id === paperField.value)?.name.toLowerCase()) : selectedPaper;
  const paperFinish = confirmedPaper?.[0];
  const productType = productId.replace(/^whcc-/, '');
  const flatPrint = ['photo-print', 'photographic-print', 'fine-art-print'].includes(productType);
  const labPreview = Boolean(renderProduct && productId.startsWith('whcc-') && !privateGallery);
  const renderId = labPreview && !updating && !configError && (!live || config?.ready) && ['configure','review'].includes(step) ? option?.id : null;
  const [frameQuery, setFrameQuery] = useState('');
  const [frameFinish, setFrameFinish] = useState('All');
  const [browseFrames, setBrowseFrames] = useState(null);
  const frameField = config?.fields.find(field => field.key === 'moulding');
  const selectedMoulding = frameField?.value;
  const prepared = renderId && config?.mouldingPreviews?.[selectedMoulding || ''];
  const preparedUrl = prepared?.imageUrl;
  const isCanvas = productId === 'whcc-gallery-wrap';
  const edge = config?.fields.find(field => field.key === 'gallery_wrap_edge')?.value;
  const canvasSource = labPreview && isCanvas && edge === 'no_edge'
    ? photo?.imageUrl.replace(/\?variant=CARD$/, '?variant=FULL') : undefined;
  const scope = JSON.stringify([photoId, productId]);
  const borderField = config?.fields.find(field => field.key === 'dynamic_borders');
  const borderEnabled = borderField?.value === 'border';
  const borderGroup = borderField && JSON.stringify([
    scope, config.fields.filter(field => field !== borderField && field.value).map(({ key, value }) => [key, value]),
  ]);
  const sizeField = config?.fields.find(field => field.key === 'size');
  const requestedSize = updating && changed === 'size'
    ? sizeField?.values.find(value => value.id === choices.size)?.name || option?.size : option?.size;
  const wantsBorder = updating && changed === 'dynamic_borders' ? choices.dynamic_borders === 'border' : borderEnabled;
  const photoSource = photo?.imageUrl;
  const fullSource = photoSource?.replace(/([?&]variant=)CARD(?=&|$)/, '$1FULL');
  const [fullPhoto, setFullPhoto] = useState(null);
  useEffect(() => {
    if (!fullSource || !photoId || privateGallery) return;
    let active = true;
    decodePreview(fullSource).then(image => {
      if (active) setFullPhoto({ photoId, url: fullSource, landscape: image.naturalWidth >= image.naturalHeight });
    }).catch(() => {});
    return () => { active = false; };
  }, [fullSource, photoId, privateGallery]);
  const paperGroup = paperFinish && JSON.stringify([
    scope, option?.size, config?.fields.filter(field => field !== paperField && field.value).map(({ key, value }) => [key, value]),
  ]);
  const previousRenders = useRef(new Map());
  const [rendered, setRendered] = useState(null);
  const [renderError, setRenderError] = useState(null);
  const [renderAttempt, setRenderAttempt] = useState(0);
  const renderKey = renderId && JSON.stringify([scope, renderId]);
  const size = option?.size;
  const canvasSize = isCanvas ? config?.labels.find(label => label.key === 'size')?.value : undefined;
  const canvasDepth = isCanvas ? config?.labels.find(label => label.key === 'depth')?.value : undefined;
  useEffect(() => {
    if (!renderKey) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const cache = previousRenders.current;
        let result = cache.get(renderKey);
        if (!result) {
          const { imageUrl } = preparedUrl
            ? { imageUrl: preparedUrl }
            : await renderProduct(photoId, renderId, controller.signal);
          if (controller.signal.aborted) return;
          const [{ image, fingerprint }, wrapPhoto] = await Promise.all([
            readProof(imageUrl, Boolean(paperFinish || borderGroup)),
            canvasSource && decodePreview(canvasSource).catch(() => null),
          ]);
          if (controller.signal.aborted) return;
          result = { scope, renderKey, imageUrl, fingerprint, paperGroup, paperFinish, size,
            ratio: image.naturalWidth / image.naturalHeight, cors: image.crossOrigin, borderGroup, borderEnabled, edge, canvasSource: wrapPhoto ? canvasSource : undefined, canvasSize, canvasDepth };
          if (cache.size >= 128) cache.delete(cache.keys().next().value);
          cache.set(renderKey, result);
        }
        const samePaperProof = result.paperGroup && [...cache.values()].some(previous =>
          previous.paperGroup === result.paperGroup && previous.paperFinish !== result.paperFinish
          && (previous.imageUrl === result.imageUrl || result.fingerprint && previous.fingerprint === result.fingerprint));
        const plainProof = result.borderEnabled && [...cache.values()].find(previous =>
          previous.borderGroup === result.borderGroup && !previous.borderEnabled);
        const renderedBorder = Boolean(plainProof?.fingerprint && result.fingerprint && plainProof.fingerprint !== result.fingerprint);
        setRendered({ ...result, paperEffect: samePaperProof ? result.paperFinish : undefined, renderedBorder });
        setRenderError(null);
      } catch {
        if (!controller.signal.aborted) setRenderError({ renderKey, renderAttempt });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [scope, renderKey, photoId, renderId, renderProduct, renderAttempt, preparedUrl,
    paperGroup, paperFinish, size, edge, canvasSource, canvasSize, canvasDepth, borderGroup, borderEnabled]);
  const displayed = rendered?.scope === scope ? rendered : null;
  const previewError = renderError?.renderKey === renderKey && renderError?.renderAttempt === renderAttempt;
  const useBorderIllustration = flatPrint && wantsBorder && (!displayed?.renderedBorder || displayed.renderKey !== renderKey);
  const instantCrop = flatPrint && (!displayed || displayed.size !== requestedSize || displayed.borderEnabled !== wantsBorder || useBorderIllustration);
  const printSize = /^\d+(?:\.\d+)?\s*[×x]\s*\d+(?:\.\d+)?$/i.test(requestedSize || '')
    ? printDimensions(requestedSize.replace(/\s+/g, '').toLowerCase()) : null;
  const layoutSource = fullPhoto?.photoId === photoId ? fullPhoto : null;
  const landscape = layoutSource?.landscape ?? (displayed?.ratio || 1) >= 1;
  const dimensions = printSize && (landscape
    ? [Math.max(printSize.width, printSize.height), Math.min(printSize.width, printSize.height)]
    : [Math.min(printSize.width, printSize.height), Math.max(printSize.width, printSize.height)]);
  const borderWidth = useBorderIllustration && dimensions ? Math.max(0.25, 0.05 * Math.min(...dimensions)) : 0;
  const imageStyle = {
    '--proof-ratio': instantCrop && dimensions ? dimensions[0] / dimensions[1] : displayed?.ratio || 1,
    '--proof-border-x': borderWidth ? 100 * borderWidth / dimensions[0] + '%' : useBorderIllustration ? '5%' : '0%',
    '--proof-border-y': borderWidth ? 100 * borderWidth / dimensions[1] + '%' : useBorderIllustration ? '5%' : '0%',
  };
  const usingLabImage = displayed && (!instantCrop || (displayed.size === requestedSize && displayed.borderEnabled === wantsBorder));
  const initialFrame = !displayed && selectedMoulding && browseFrames?.previews?.[selectedMoulding];
  const proofSource = usingLabImage ? displayed.imageUrl : (flatPrint && layoutSource?.url) || initialFrame?.imageUrl || photoSource;
  const previewPending = updating || (renderKey && displayed?.renderKey !== renderKey && !previewError);
  function previewFailed() {
    if (!displayed || displayed.renderKey !== renderKey) return;
    previousRenders.current.delete(renderKey);
    setRendered(null);
    setRenderError({ renderKey, renderAttempt });
  }
  const proof = labPreview && photo && <figure className="print-wizard__stage">
    <div className="print-wizard__media">
      {isCanvas && displayed && previewView === 'room' ? <PrintMockup
        photo={{ ...photo, imageUrl: displayed.imageUrl, alt: photo.title + ' · Angled view' }}
        product={productId} canvasSource={displayed.canvasSource} canvasEdge={displayed.edge}
        canvasLabels={[{ key: 'size', value: displayed.canvasSize || '' }, { key: 'depth', value: displayed.canvasDepth || '' }]}
        onImageError={previewFailed}
      /> : <div className="print-mockup print-mockup--photograph">
        <div className="print-mockup__proof-image" data-crop={instantCrop && Boolean(dimensions)} data-border={useBorderIllustration || undefined} style={imageStyle}>
          <div className="print-mockup__proof-surface" data-paper-effect={displayed?.paperFinish === selectedPaper?.[0] ? displayed?.paperEffect : undefined}>
            <img alt={photo.title + ' · Print preview'} src={proofSource} crossOrigin={usingLabImage ? displayed.cors || undefined : undefined}
              referrerPolicy="no-referrer" onError={usingLabImage ? previewFailed : undefined} />
          </div>
        </div>
      </div>}
    </div>
    {isCanvas && <div className="print-wizard__view" role="group" aria-label="Canvas view">
      <button type="button" disabled={!displayed} aria-pressed={previewView === 'room'} onClick={() => setPreviewView('room')}>Angled view</button>
      <button type="button" disabled={!displayed} aria-pressed={previewView === 'product'} onClick={() => setPreviewView('product')}>Front view</button>
    </div>}
    {previewError && !flatPrint && <figcaption className="print-wizard__preview-retry">
      <button type="button" onClick={() => setRenderAttempt(n => n + 1)}>Try loading the preview again</button>
    </figcaption>}
    <span className="print-wizard__sr-only" role="status">{previewPending && !instantCrop ? 'Loading preview' : ''}</span>
  </figure>;
  const guide = materialGuides[productId.replace(/^whcc-/, '')];
  const canvasPreview = ['canvas-wrap', 'gallery-wrap'].includes(productId.replace(/^whcc-/, ''));
  const material = materialMockups[productId.replace(/^whcc-/, '')];
  const finishes = [...new Set(options.map(item => item.finish))].sort(comparePhotoFinishes);
  const comparisonSamples = [...new Set(live
    ? (paperField?.values || []).map(value => paperSamples.get(value.name.toLowerCase()))
    : finishes.map(finish => paperSample(productId, finish)))].filter(Boolean)
    .sort((a, b) => comparePhotoFinishes(a[0], b[0]));
  const compareFinishes = comparisonSamples.length > 0 && <button type="button" className="print-wizard__compare"
    aria-haspopup="dialog" aria-controls={comparisonId} onClick={() => comparisonDialog.current?.showModal()}>
    {comparisonSamples.length > 1 ? 'Compare finishes' : 'View paper sample'}
  </button>;
  const compareTextures = textureField && <button type="button" className="print-wizard__compare" aria-haspopup="dialog"
    aria-controls={textureId} onClick={() => textureDialog.current?.showModal()}>Compare textures</button>;
  const optionRows = config ? catalogRows(config.fields) : [];
  const mainOptionKeys = ['surface', 'texture', 'size', 'dynamic_borders', 'canvas_type', 'depth', 'gallery_wrap_edge'];
  const isMainOption = field => field === paperField || mainOptionKeys.includes(field.key);
  function renderControl([slot, field]) {
    const draftValue = updating && changed === field.key ? choices[field.key] || '' : field.value;
    return <CatalogControl key={slot} field={field} id={fieldPrefix + field.key} value={draftValue} busy={updating && changed !== field.key}
      paper={field === paperField} texture={field === textureField} compare={field === paperField ? compareFinishes : field === textureField ? compareTextures : null}
      onChange={value => {
        const next = { ...(updating ? choices : config.selections) };
        if (value) next[field.key] = value;
        else delete next[field.key];
        setChanged(field.key);
        setChoices(next);
      }} />;
  }
  const sizes = [...new Set(options.map(item => item.size))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sizeOptions = new Map(options.filter(item => item.finish === option?.finish).map(item => [item.size, item]));
  const available = allowances.find(item => item.optionId === option?.id)?.remaining || 0;
  const remaining = allowances.reduce((sum, item) => sum + item.remaining, 0);
  const count = rows.reduce((sum, row) => sum + row.quantity, 0);
  const extraTotal = rows.reduce((sum, row) => {
    const choice = photos.find(item => item.id === row.itemId)?.options.find(item => item.id === row.optionId);
    return sum + (row.kind === 'extra' ? (choice?.priceCents || 0) * row.quantity : 0);
  }, 0);
  function go(next) {
    if (next === 'review' && isCanvas) setPreviewView('product');
    setStep(next);
    requestAnimationFrame(() => { heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView({ block: 'start', behavior: 'instant' }); });
  }
  function preloadCard(item) {
    if (!configureProduct || !item?.dynamic) return;
    configureProduct(photo.id, item.id, {}).then(data => {
      const frames = data.fields.find(field => field.key === 'moulding')?.values;
      const ids = frames ? frames.slice(0, 4).map(frame => frame.id) : [''];
      for (const id of ids) {
        const preview = data.mouldingPreviews?.[id];
        if (preview) {
          const image = new Image();
          image.referrerPolicy = 'no-referrer';
          image.src = preview.imageUrl;
        }
      }
    }).catch(() => {});
  }

  function choosePhoto(item) {
    setChoices({});
    const first = item.options[0];
    setPreviewView('room');
    setPhotoId(item.id); setOptionId(first?.id || null); setProductId(printProduct(first).id);
    setKind(allowances.some(row => row.optionId === first?.id && row.remaining > 0) ? 'included' : 'extra');
    go('products');
  }
  function chooseProduct(id) {
    setChoices({});
    const first = photo.options.find(item => item.dynamic && printProduct(item).id === id) || photo.options.find(item => printProduct(item).id === id);
    setPreviewView('room');
    setBrowseFrames(null);
    setFrameQuery('');
    setFrameFinish('All');
    setChanged('');
    go(first?.dynamic && id === 'whcc-framed-print' ? 'frames' : 'configure');
    setProductId(id); setOptionId(first?.id || null);
    setKind(allowances.some(row => row.optionId === first?.id && row.remaining > 0) ? 'included' : 'extra');
  }
  async function launchEditor(offer, name) {
    setOpeningEditor(name);
    setEditorError(false);
    try {
      await openEditor(photo.id, offer.id);
    } catch {
      setEditorError(true);
      setOpeningEditor(null);
      go('products');
    }
  }
  function add() {
    if (onAdd?.(photo.id, option.id, kind) !== false) go('review');
  }
  const title = step === 'photos' ? 'Choose your photograph.' : step === 'products' ? 'Choose a print type.' : step === 'frames' ? 'Choose a frame.' : step === 'configure' ? product.name : 'Make sure it feels right.';
  if (openingEditor && photo) return <section className="print-wizard print-wizard__opening" aria-label="Photo editor">
    <header className="print-wizard__topbar"><span className="print-wizard__brand">Jazzr Photography</span>
      <span className="print-wizard__exit">{openingEditor}</span></header>
    <div className="print-wizard__opening-workspace">
      <div className="print-wizard__opening-status" role="status">
        <h2 tabIndex={-1} ref={element => element?.focus()}>Loading your photo editor…</h2>
        <p>{photo.title}</p>
      </div>
      <figure className="print-wizard__opening-preview">
        <img src={photo.imageUrl} alt={photo.alt || photo.title} referrerPolicy="no-referrer" />
      </figure>
      <div className="print-wizard__opening-options" aria-hidden="true">
        <span /><span /><span />
      </div>
    </div>
  </section>;
  return <section className="print-wizard" aria-label="Print Shop">
    <header className="print-wizard__topbar"><span className="print-wizard__brand">Print Shop</span>
    <nav className="print-wizard__steps" aria-label="Print steps">
      <button type="button" aria-current={step === 'photos' ? 'step' : undefined} onClick={() => go('photos')}>Photo</button>
      <button type="button" aria-current={['configure','products','frames'].includes(step) ? 'step' : undefined} disabled={!photo} onClick={() => go('products')}>Print</button>
      <button type="button" aria-current={step === 'review' ? 'step' : undefined} disabled={privateGallery ? !rows.length : step === "frames" || !option || (live && (updating || configError || !config?.ready))} onClick={() => go('review')}>Review{privateGallery && count ? ` (${count})` : ''}</button>
    </nav>
    <div className="print-wizard__exit">{onExit ? <button type="button" onClick={onExit}>Digital photos</button>
      : cartHref ? <a href={cartHref}>Cart ({cartCount})</a>
      : homeHref ? <a href={homeHref}>Back to website</a> : null}</div></header>
    <header className="print-wizard__heading"><h2 ref={heading} tabIndex={-1}>{title}</h2><p>{step === 'photos' ? 'Start with the image you love. We’ll help you find its home.' : step !== 'review' ? photo?.title : 'A preview of your choices. Nothing is ordered or charged.'}</p></header>
    {step === 'photos' ? <>
      {privateGallery ? <p className="print-wizard__package" aria-live="polite">{remaining} included {remaining === 1 ? 'print' : 'prints'} left · {packageLabel}</p> : null}
      <div className="print-wizard__gallery">{photos.map(item => <button className="print-wizard__photo" type="button" key={item.id} onClick={() => choosePhoto(item)} aria-label={`Choose ${item.title}`}>
        <span className="print-wizard__photo-image"><img src={item.imageUrl} alt={item.alt || item.title} loading="lazy" decoding="async" referrerPolicy="no-referrer" draggable={false} /></span>
        <span className="print-wizard__photo-caption"><strong>{item.title}</strong><span>Explore prints <span aria-hidden="true">↗</span></span></span>
      </button>)}</div>
    </> : null}
    {step === 'products' && photo && <div className="print-wizard__types">{products.map(item => {
      const offered = photo.options.filter(choice => printProduct(choice).id === item.id);
      const thumb = thumbnails[item.id.replace(/^whcc-/, '')];
      const dynamicOffer = offered.find(choice => choice.dynamic);
      const hosted = !privateGallery && openEditor && dynamicOffer && offered.every(choice => choice.dynamic);
      return <button key={item.id} type="button"
        onPointerEnter={hosted ? undefined : () => preloadCard(dynamicOffer)} onFocus={hosted ? undefined : () => preloadCard(dynamicOffer)}
        onClick={hosted ? () => launchEditor(dynamicOffer, item.name) : () => chooseProduct(item.id)}>
        <img src={thumb?.src || thumb || photo.imageUrl} alt="" />
        <strong>{item.name}</strong><span>{hosted ? 'Customize print' : dynamicOffer ? 'Choose options' : 'From ' + printMoney(Math.min(...offered.map(choice => choice.priceCents)))}</span>
      </button>;
    })}</div>}
    {step === 'products' && editorError && <p className="print-wizard__feedback" role="alert">The print editor couldn’t open. Choose your print to try again.</p>}
    {['configure','frames'].includes(step) && photo && <button type="button" className="print-wizard__back" onClick={() => go('products')}>← Back to print types</button>}
    {step === 'frames' && photo && (frameField ? <FrameGallery
      query={frameQuery} setQuery={setFrameQuery} finish={frameFinish} setFinish={setFrameFinish}
      frames={frameField.values}
      previews={browseFrames?.previews || config.mouldingPreviews}
      exampleSize={browseFrames?.size || config.size}
      selected={browseFrames ? selectedMoulding : undefined}
      onChoose={moulding => {
        if (!browseFrames) setBrowseFrames({ previews: config.mouldingPreviews, size: config.size });
        setChoices({ ...config.selections, moulding });
        setChanged('moulding');
        go('configure');
      }}
    /> : remote?.key === requestKey && remote.error ? <div role="alert">Frames couldn’t load. <button type="button" onClick={() => setRetry(n => n + 1)}>Try again</button></div> : <p role="status">Loading frames…</p>)}
    {step === 'configure' && photo ? <div className="print-wizard__layout print-wizard__editor">
      {proof || <figure className="print-wizard__stage">
        <div className="print-wizard__media"><PrintMockup photo={photo} product={productId} size={option?.size} finish={option?.finish} view={previewView} /></div>
        {(productType === 'framed-print' || canvasPreview || material) && <div className="print-wizard__view" role="group" aria-label="Preview view">
          <button type="button" aria-pressed={previewView === 'room'} onClick={() => setPreviewView('room')}>{material ? 'Material preview' : canvasPreview ? 'Canvas preview' : 'Framed preview'}</button>
          <button type="button" aria-pressed={previewView === 'product'} onClick={() => setPreviewView('product')}>Print preview</button>
        </div>}
      </figure>}
      <div className="print-wizard__configuration print-wizard__edit-panel">
        {(product.description || guide) && <div className="print-wizard__product-copy">{product.description && <p>{product.description}</p>}{guide && <a href={`https://www.whcc.com/products/${guide[1]}`} target="_blank" rel="noreferrer">{guide[0]} at WHCC ↗</a>}</div>}
        {options.some(item => item.dynamic) && options.length > 1 && <label>Pricing option <select value={baseOption.id} onChange={e => { setChoices({}); setOptionId(e.target.value); }}>{options.map(item => <option key={item.id} value={item.id}>{item.dynamic ? 'WHCC catalog' : item.size + ' · ' + printFinishLabel(item.finish)}</option>)}</select></label>}
        {configError && <div className="print-wizard__option-status" role="alert">
          Couldn’t update your choices. <button type="button" onClick={() => setRetry(n => n + 1)}>Try again</button>
          <button type="button" onClick={() => { setChoices({}); setRetry(n => n + 1); }}>Reset choices</button>
        </div>}
        {live && !config && !configError && <p className="print-wizard__initial-options" role="status">Loading print options…</p>}
        {option ? <>
          {live && frameField && <div className="print-frames__selected">
            <strong>{frameField.values.find(f => f.id === (updating && changed === 'moulding' ? choices.moulding : selectedMoulding))?.name}</strong>
            <button type="button" onClick={() => go('frames')}>Change frame</button>
          </div>}
          {live ? <>
            {optionRows.filter(([, field]) => isMainOption(field)).map(renderControl)}
            {optionRows.some(([, field]) => !isMainOption(field)) && <details className="print-wizard__more-options">
              <summary>More options</summary>
              <div>{optionRows.filter(([, field]) => !isMainOption(field)).map(renderControl)}</div>
            </details>}
          </> : <>
          <fieldset><legend>{productType === 'framed-print' ? 'Frame' : 'Paper finish'} {compareFinishes}</legend><div className="print-wizard__choices">{finishes.map(finish => {
            const matches = options.filter(item => item.finish === finish);
            const target = matches.find(item => item.size === option.size) || matches[0];
            return <button type="button" key={finish} aria-pressed={option.finish === finish} onClick={() => setOptionId(target.id)}>{printFinishLabel(finish)}</button>;
          })}</div></fieldset>
          <fieldset><legend>Size <span>inches</span></legend><div className="print-wizard__choices">{sizes.map(size => {
            const availableSize = sizeOptions.get(size);
            return <button type="button" key={size} disabled={!availableSize} aria-pressed={option.size === size} onClick={() => setOptionId(availableSize.id)}>{size}</button>;
          })}</div></fieldset>
          </>}
          {privateGallery ? <fieldset><legend>Included or extra</legend><div className="print-wizard__allocation">
            <button type="button" aria-pressed={kind === 'included'} disabled={!available} onClick={() => setKind('included')}>Use included print <small>{available ? `${available} left for this option` : 'Not available for this option'}</small></button>
            <button type="button" aria-pressed={kind === 'extra'} onClick={() => setKind('extra')}>Extra print <small>{printMoney(option.priceCents)} each</small></button>
          </div></fieldset> : null}
          <div className="print-wizard__editor-total">
          <div className="print-wizard__price"><strong>{privateGallery && kind === 'included' ? 'Included' : (option.priceCents === null ? 'Price unavailable' : printMoney(option.priceCents))}</strong><span>{privateGallery && kind === 'included' ? 'From your package allowance' : 'Before shipping and tax'}</span></div>
          <button className="print-wizard__primary" type="button" disabled={saving || (live && (updating || configError || !config?.ready)) || (privateGallery && kind === 'included' && !available)} onClick={privateGallery ? add : () => go('review')}>{privateGallery ? kind === 'included' ? 'Add included print' : `Add extra print · ${printMoney(option.priceCents)}` : 'Review this print'} <span aria-hidden="true">→</span></button>
          </div>
        </> : !live && <p className="print-wizard__unoffered">Explore the look of this print. It isn’t offered for this photograph yet.</p>}
      </div>
    </div> : null}
    {step === 'review' ? <div className="print-wizard__layout print-wizard__review">
      {privateGallery ? <div className="print-wizard__review-list">{rows.map((row, index) => {
        const item = photos.find(item => item.id === row.itemId);
        const choice = item?.options.find(option => option.id === row.optionId);
        if (!choice) return null;
        return <article className="print-wizard__review-row" key={`${row.itemId}-${row.optionId}-${row.kind}`}>
          <PrintMockup photo={item} product={printProduct(choice).id} size={choice.size} finish={choice.finish} miniature />
          <div><h3>{item.title}</h3><p>{row.quantity} × {choice.size} {printProduct(choice).name}</p><p>{printFinishLabel(choice.finish)} · {row.kind === 'included' ? 'Included in your package' : `Extra ${printMoney(choice.priceCents * row.quantity)}`}</p></div>
          <button type="button" className="print-wizard__text-button" disabled={saving} onClick={() => onRemove?.(index)} aria-label={`Remove print ${index + 1}`}>Remove</button>
        </article>;
      })}{!rows.length ? <p>No prints chosen yet.</p> : null}<button type="button" className="print-wizard__secondary" onClick={() => go('photos')}>Add another photograph</button></div> : photo && option ? proof || <figure className="print-wizard__stage"><div className="print-wizard__media"><PrintMockup photo={photo} product={productId} size={option.size} finish={option.finish} view="product" /></div><figcaption>Print preview · {option.size} in.</figcaption></figure> : null}
      <div className="print-wizard__configuration print-wizard__order-summary">
        <h3>{privateGallery ? 'Your print selection' : photo?.title}</h3>
        {privateGallery ? <><p>{count} {count === 1 ? 'print' : 'prints'} · {rows.filter(row => row.kind === 'included').reduce((sum, row) => sum + row.quantity, 0)} included</p><p>{remaining} included {remaining === 1 ? 'print' : 'prints'} remaining</p></> : <><p>{option?.size} {product.name}</p>{live ? config?.labels.filter(label => label.key !== 'size').map(label => <p key={label.key}>{label.name} · {label.name.toLowerCase() === 'paper' ? printFinishLabel(label.value) : label.value}</p>) : <p>{printFinishLabel(option?.finish)}</p>}</>}
        {!privateGallery && compareFinishes}
        <div className="print-wizard__price"><span>{privateGallery ? 'Extra prints subtotal' : 'Print price'}</span><strong>{printMoney(privateGallery ? extraTotal : option?.priceCents || 0)}</strong></div>
        <p className="print-wizard__fine-print">Shipping and taxes are not calculated.{privateGallery ? ' You pay shipping on included prints.' : ''}</p>
        {privateGallery ? <><button className="print-wizard__primary" type="button" disabled={saving} onClick={onSave}>{saving ? 'Saving…' : 'Save print choices'}</button><button className="print-wizard__text-button" type="button" disabled={saving} onClick={onReload}>Reload saved choices</button></> : <button type="button" className="print-wizard__secondary" onClick={() => go('configure')}>Change size or finish</button>}
        {!privateGallery && photo?.checkoutUrl && option?.product?.startsWith('whcc-') ? <a className="print-wizard__primary" href={`${photo.checkoutUrl}?option=${encodeURIComponent(option.id)}`}>Continue to shipping</a> : <button className="print-wizard__primary" type="button" disabled>{privateGallery ? 'Pay for prints — unavailable' : 'Ordering coming soon'}</button>}
        {(!photo?.checkoutUrl || !option?.product?.startsWith('whcc-')) && <p className="print-wizard__fine-print">No payment is taken.</p>}
      </div>
    </div> : null}
    {comparisonSamples.length > 0 && <FinishComparison dialog={comparisonDialog} id={comparisonId} samples={comparisonSamples} selected={selectedPaper}
      title={comparisonSamples.length > 1 ? 'Compare paper finishes' : 'Paper finish'} source="https://www.whcc.com/help/product-comparison/print-surface-comparison/" />}
    {textureField && <FinishComparison dialog={textureDialog} id={textureId} samples={[...textureSamples.values()]} selected={textureSamples.get(textureField.value)}
      title="Compare print textures" source="https://www.whcc.com/products/photographic-prints/#print-surfaces" />}
    {error ? <p className="print-wizard__feedback" role="alert">{error}</p> : null}
    {notice ? <p className="print-wizard__feedback" role="status">{notice}</p> : null}
  </section>;
}
