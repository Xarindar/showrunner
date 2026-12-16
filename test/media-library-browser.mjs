import * as fs from 'node:fs';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
const output = path.join(fs.mkdtempSync(path.join(tmpdir(), 'showrunner-media-')), 'fixture.js');
fs.mkdirSync('.tmp', {recursive:true});
(async () => {
  await build({ stdin: { contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {MediaLibraryWorkspace} from './modules/media/media-library-workspace';
    import {StudioPrintReview} from './modules/prints/studio-print-review';
    import {loadStudioPrintReview} from './modules/prints/studio-order-actions';
    import {StudioAddressForm} from './modules/prints/studio-address-form';
    import { NotificationProvider } from './components/ui/notifications.tsx';
    import './app/admin/notifications.css';
    import './app/globals.css'; import './app/admin/design-tokens.css'; import './app/admin/design-system.css';
    const root=createRoot(document.getElementById('root'));
    const asset={id:'test-file',filename:'Garden.jpg',folder:'',mimeType:'image/jpeg',driver:'R2',displayUrl:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="300" height="200"%3E%3Crect width="300" height="200" fill="%2354755b"/%3E%3C/svg%3E',tags:[],width:300,height:200,sizeBytes:1024,alt:'Garden',usageCount:0};
    Object.assign(asset,{fullUrl:asset.displayUrl,heroUrl:asset.displayUrl,createdAt:'2026-10-26',focalPointX:0.5,focalPointY:0.5,caption:'',credit:'',usageContext:'',isPrivate:false});
    window.folders=[{name:'empty folder',count:0}]; window.assets=[asset,{...asset,id:'second',filename:'Second.jpg'},{...asset,id:'third',filename:'Third.jpg'}];
    window.filters={scope:'all',folder:'',kind:'all',tag:'',q:'',page:1,sort:'newest'};
    window.render=()=>root.render(<NotificationProvider><MediaLibraryWorkspace canOrderPrints key={window.filters.folder} assets={window.assets.filter(a=>a.folder===window.filters.folder&&(window.filters.kind==='all'||a.mimeType.startsWith(window.filters.kind+'/')))} folders={window.folders} filters={window.filters} activeCount={3} archivedCount={0} builtInCount={0} canUpload={true} errorMessage="" needsAltCount={0} pageCount={1} privateCount={0} recentCount={3} resultCount={window.assets.filter(a=>a.folder===window.filters.folder&&(window.filters.kind==='all'||a.mimeType.startsWith(window.filters.kind+'/'))).length} savedMessage="" tags={[{name:"Venue",count:2},{name:"Garden",count:1}]}/></NotificationProvider>);
    document.addEventListener('click',event=>{const link=event.target.closest('a[href^="/admin/modules/media"]');if(!link)return;event.preventDefault();window.filters={...window.filters,folder:new URL(link.href).searchParams.get('folder')||'',folderFilter:new URL(link.href).searchParams.get('folderFilter')==='1'};window.render()});
    if (location.pathname === '/studio-settings') {
      root.render(<NotificationProvider><StudioAddressForm address={null} revision={0} countries={[{code:'US',label:'United States'}]} /></NotificationProvider>);
    } else if (location.pathname === '/mock-whcc') {
      const name = new URLSearchParams(location.search).get('product');
      root.render(<><h1>WHCC Editor</h1><p>{name}</p><a href="/studio-review">Continue to shipping</a></>);
    } else if (location.pathname === '/studio-review') {
      loadStudioPrintReview('design').then(initial => root.render(<NotificationProvider><StudioPrintReview id="design" initial={initial} /></NotificationProvider>));
    } else window.render();`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle:true, outfile:output, jsx:'automatic', loader: { '.webp': 'dataurl' }, plugins:[{name:'fixture',setup(b){
      b.onResolve({filter:/^(next\/navigation|next\/image|next\/link|@\/components\/ui\/notifications|.*studio-order-actions|\.\/studio-address-actions|\.\/actions|@\/modules\/media\/actions)$/}, a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({loader:'jsx',resolveDir:process.cwd(),contents:
        path==='next/navigation'?`export const useRouter=()=>({push(url){window.filters={...window.filters,folder:new URL(url,'http://localhost').searchParams.get('folder')||'',kind:new URL(url,'http://localhost').searchParams.get('kind')||'all',q:new URL(url,'http://localhost').searchParams.get('q')||'',folderFilter:new URL(url,'http://localhost').searchParams.get('folderFilter')==='1'};window.render()},refresh(){window.render()}});`:
        path==='next/image'?`import React from 'react';export default function Image({fill,priority,unoptimized,...props}){return <img {...props} style={{width:'100%',height:'100%',objectFit:'cover'}}/>}`:
        path==='next/link'?`import React from 'react';export default function Link(props){return <a {...props}/>}`:
        path.includes('notifications')?`
          import { useCallback } from 'react';
          import { useNotify as useRealNotify } from './components/ui/notifications.tsx';
          export { Notification } from './components/ui/notifications.tsx';
          export function useNotify() {
            const notify = useRealNotify();
            return useCallback((message, tone) => { window.lastNotice = message; notify(message, tone); }, [notify]);
          }`:
        path==='./studio-address-actions'?`
          export async function saveStudioPrintAddress(state, data) {
            window.localStorage.setItem('studio-address', JSON.stringify(Object.fromEntries(data)));
            return { message: 'Studio address saved.', revision: 1 };
          }`:
        path.endsWith('studio-order-actions')?`
          const address = JSON.parse(window.localStorage.getItem('studio-address') || 'null');
          const countries = [{ code: 'US', label: 'United States' }];
          let order = null;
          export async function loadStudioPrintOrder() {
            return { data: { enabled: true, products: [{ ref: 'photo-print', name: 'Photo Print' }, { ref: 'framed-print', name: 'Framed Print' }], recent: [] } };
          }
          export async function openStudioPrintEditor(id, ref) {
            const name = ref === 'framed-print' ? 'Framed Print' : 'Photo Print';
            window.localStorage.setItem('studio-product', name);
            return { data: '/mock-whcc?product=' + encodeURIComponent(name) };
          }
          export async function editStudioPrintDesign() { return openStudioPrintEditor('test-file', 'framed-print'); }
          export async function loadStudioPrintReview() {
            return { filename: 'Garden.jpg', studio: { address, revision: 1 }, countries, finished: true, expired: false, order };
          }
          export async function requestStudioPrintQuote(id, data) {
            window.lastShippingChoice = data.get('addressChoice');
            return { data: { id: 'design', revision: 1, address: data.get('addressChoice') === 'studio' ? address : Object.fromEntries(data),
              summary: { title: window.localStorage.getItem('studio-product'), quantity: 2, options: [{name:'Size',description:'8 x 10'}],
                printCents: 1000, previewUrl: 'https://proof.example/print', shippingCents: 425, taxCents: 100, otherCents: 0, totalCents: 1525 } } };
          }
          export async function placeStudioPrintOrder() {
            window.printAttempts = (window.printAttempts || 0) + 1;
            if (window.printAttempts <= 2) return { error: 'WHCC could not confirm this order.' };
            order = { id:'design', status:'submitting', reference:'studio-reference', submissionId:'whcc-submission',
              canRetry:false, orderNumbers:[], title:'Framed Print', quantity:2 };
            return { data: order };
          }
          export async function checkStudioPrintOrder() { return { data: { ...order, status:'placed', orderNumbers:['WHCC123'] } }; }
        `:
        `export async function uploadLibraryAsset(data){window.uploads=(window.uploads||[]);window.uploads.push({name:data.get('file').name,folder:data.get('folder')||'',alt:data.get('alt')});return {asset:{id:'uploaded',filename:data.get('file').name}}};export async function createMediaFolder(data){const name=[data.get('parent'),data.get('name')].filter(Boolean).join('/');window.folders.push({name,count:0});return {name}};export async function moveMediaAssetToFolder(data){window.moves=(window.moves||0)+1;if(window.failMove)return {error:'The file could not be moved. Please try again.'};window.assets.filter(a=>data.getAll('id').includes(a.id)).forEach(a=>a.folder=data.get('folder'));window.folders.forEach(f=>f.count=window.assets.filter(a=>a.folder===f.name).length);return {success:true}};export async function renameMediaAsset(data){window.assets.find(a=>a.id===data.get('id')).filename=data.get('name');return {success:true}};export async function changeMediaFolder(data){const folder=data.get('folder');const operation=data.get('operation');const value=data.get('value');if(operation==='delete'){const destination=data.get('migrateTo');const inside=p=>p===folder||p.startsWith(folder+'/');if(destination===null&&(window.assets.some(a=>inside(a.folder))||window.folders.some(f=>f.name.startsWith(folder+'/'))))return {error:'Choose where to move contents.',needsDestination:true};const relocate=p=>[destination||'',p.slice(folder.length+1)].filter(Boolean).join('/');window.assets.filter(a=>inside(a.folder)).forEach(a=>a.folder=relocate(a.folder));window.folders=window.folders.filter(f=>f.name!==folder);window.folders.filter(f=>f.name.startsWith(folder+'/')).forEach(f=>f.name=relocate(f.name))}else{const parent=folder.split('/').slice(0,-1).join('/');const destination=operation==='rename'?[parent,value].filter(Boolean).join('/'):[value,folder.split('/').at(-1)].filter(Boolean).join('/');window.folders.forEach(f=>{if(f.name===folder||f.name.startsWith(folder+'/'))f.name=destination+f.name.slice(folder.length)});window.assets.forEach(a=>{if(a.folder===folder||a.folder.startsWith(folder+'/'))a.folder=destination+a.folder.slice(folder.length)})}return {success:true}};export async function deleteMediaAsset(data){window.assets=window.assets.filter(a=>a.id!==data.get('id'));return {success:true}};export const archiveMediaAssetAction=()=>{};export const restoreMediaAssetAction=()=>{};export const setHeroImageAction=()=>{};export const updateMediaAssetAction=data=>{window.savedMetadata=Object.fromEntries(data);const asset=window.assets.find(a=>a.id===data.get('id'));Object.assign(asset,{filename:data.get('filename'),tags:String(data.get('tags')||'').split(',').filter(Boolean),caption:data.get('caption'),credit:data.get('credit'),alt:data.get('alt')});window.render();return {success:true};};`
      }));
    }}] });
  let pendingMarkup='', previewStarted=false, previewCanceled=false;
  const server=createServer((req,res)=>{if(req.url==='/pending-folder'){res.end(pendingMarkup);return}if(req.url==='/slow-preview.webp'){previewStarted=true;res.setHeader('Content-Type','image/webp');res.flushHeaders();res.on('close',()=>{previewCanceled=true});return}if(req.url.endsWith('.js')||req.url.endsWith('.css')){res.setHeader('Content-Type',req.url.endsWith('.js')?'text/javascript':'text/css');res.end(fs.readFileSync(output.replace(/\.js$/,req.url.endsWith('.js')?'.js':'.css')))}else res.end('<html><head><link rel="stylesheet" href="/fixture.css"></head><body class="showrunner-admin" style="padding:24px"><main id="root"></main><script src="/fixture.js"></script></body></html>')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {})});
  try {
    const page=await browser.newPage({viewport:{width:1280,height:900}}); const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    assert.equal(await page.locator('[aria-label="Back to parent folder"]').getAttribute('aria-disabled'),'true');
    if (process.argv.includes('--studio-print-only')) {
      await page.goto('http://127.0.0.1:'+server.address().port+'/studio-settings');
      await page.getByLabel('Recipient').fill('Garden Studio');
      await page.getByLabel('Street address').fill('12 Main Street');
      await page.getByLabel('City').fill('Austin');
      await page.getByRole('combobox', { name: /^State/ }).selectOption('TX');
      await page.getByLabel('ZIP code').fill('78701');
      await page.getByRole('button', { name: 'Save studio address' }).click();
      await page.getByRole('status').filter({ hasText: 'Studio address saved.' }).waitFor();
      await page.goto('http://127.0.0.1:'+server.address().port);
      await page.getByRole('button', { name: 'View details for Garden.jpg', exact: true }).click();
      const details = page.getByRole('dialog', { name: 'File details', exact: true });
      await details.getByRole('button', { name: 'Order prints', exact: true }).click();
      const print = page.getByRole('dialog', { name: 'Order prints', exact: true });
      await print.getByRole('heading', {name:'Choose a print type'}).waitFor();
      const photoPrint = print.getByRole('radio', {name:'Photo Print',exact:true});
      const framedPrint = print.getByRole('radio', {name:'Framed Print',exact:true});
      const continueToWhcc = print.getByRole('button', {name:'Continue to WHCC',exact:true});
      assert(await photoPrint.isVisible());
      assert.equal(await continueToWhcc.isEnabled(), false);
      await photoPrint.press('Space');
      assert(await photoPrint.isChecked());
      await photoPrint.press('ArrowRight');
      assert(await framedPrint.isChecked());
      const thumbnails = print.locator('img');
      assert.equal(await thumbnails.count(), 2);
      await page.waitForFunction(() => [...document.querySelectorAll('dialog[open] fieldset img')]
        .every(image => image.complete && image.naturalWidth > 0));
      await print.screenshot({ path: '.tmp/studio-print-types-desktop.png' });
      await page.setViewportSize({ width: 390, height: 844 });
      await print.screenshot({ path: '.tmp/studio-print-types-mobile.png' });
      assert(await print.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth));
      await continueToWhcc.click();
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.getByRole('heading', {name:'WHCC Editor',exact:true}).waitFor();
      assert(await page.getByText('Framed Print', {exact:true}).isVisible());
      await page.getByRole('link', {name:'Continue to shipping'}).click();
      const review = page.locator('main');
      await review.getByRole('heading', { name: 'Use default studio address?' }).waitFor();
      assert(await review.getByText('12 Main Street').isVisible());
      await review.getByRole('button', { name: 'Yes', exact: true }).click();
      await review.getByText('$15.25', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.lastShippingChoice), 'studio');
      assert(await review.getByText('8 x 10').isVisible());
      await page.screenshot({ path: '.tmp/studio-print-review-desktop.png' });
      let previousAlert;
      for (let failures = 1; failures <= 2; failures++) {
        await review.getByRole('button', { name: 'Place WHCC order', exact: true }).click();
        await page.waitForFunction(count => window.printAttempts === count, failures);
        const alert = page.getByRole('alert').filter({hasText:'WHCC could not confirm this order.'});
        await alert.waitFor();
        if (previousAlert) await page.waitForFunction(node => !node.isConnected, previousAlert);
        previousAlert = await alert.elementHandle();
        assert.equal(await page.getByRole('alert').count(), 1);
      }
      await review.getByRole('button', { name: 'Place WHCC order', exact: true }).click();
      await review.getByText('whcc-submission').waitFor();
      await review.getByRole('button', { name: 'Check status', exact: true }).click();
      await review.getByText('WHCC123').waitFor();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('http://127.0.0.1:'+server.address().port+'/studio-review');
      await review.getByRole('button', { name: 'No', exact: true }).click();
      await review.getByLabel('Recipient').fill('Alternate Recipient');
      await review.getByLabel('Street address').fill('20 Second Street');
      await review.getByLabel('City').fill('Chicago');
      await review.getByRole('combobox', { name: /^State/ }).selectOption('IL');
      await review.getByLabel('ZIP code').fill('60601');
      await page.screenshot({ path: '.tmp/studio-print-address-mobile.png' });
      assert(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
      await review.getByRole('button', { name: 'Review order', exact: true }).click();
      await review.getByText('20 Second Street', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.lastShippingChoice), 'custom');
      assert.deepEqual(errors, []);
      console.log('Studio print browser flow passed on desktop and mobile.');
      return;
    }
    if (!process.argv.includes('--navigation-only')) {
    const crumbs=await page.getByRole('navigation',{name:'Folder path',exact:true}).boundingBox();
    const search=await page.getByRole('search').boundingBox();
    assert(crumbs.y>=search.y+search.height);
    const initialFile=await page.locator('[data-media-id="test-file"]').boundingBox();
    const initialNeighbor=await page.locator('[data-media-id="second"]').boundingBox();
    const card=page.locator('[data-media-id="test-file"]');
    const check=card.getByRole('checkbox');
    assert.equal(await check.evaluate(n=>getComputedStyle(n.parentElement).opacity),'0');
    await check.focus();
    assert.equal(await check.evaluate(n=>getComputedStyle(n.parentElement).opacity),'1');
    await check.press('Space');
    assert(await check.isChecked());
    await page.getByRole('heading',{name:'Media',exact:true}).click();
    assert.equal(await check.evaluate(n=>getComputedStyle(n.parentElement).opacity),'1');
    await check.uncheck();
    const cardOptions=card.locator('summary');const optionsBounds=await cardOptions.boundingBox();
    assert(optionsBounds.y>initialFile.y+initialFile.height/2,'Options belong at the bottom of the card');
    assert.equal(await cardOptions.evaluate(n=>getComputedStyle(n).boxShadow),'none');
    await page.screenshot({path:'.tmp/media-card-controls.png'});

    await page.mouse.move(initialFile.x+60,initialFile.y+60);await page.mouse.down();await page.mouse.move(initialFile.x+80,initialFile.y+80,{steps:3});
    const pickedNeighbor=await page.locator('[data-media-id="second"]').boundingBox();
    assert.equal(await page.locator('[data-media-id="test-file"]').getAttribute('data-picked-up'),'true');
    assert(Math.abs(initialNeighbor.x-pickedNeighbor.x)<2 && Math.abs(initialNeighbor.y-pickedNeighbor.y)<2);
    await page.keyboard.press('Escape');await page.mouse.up();
    await page.getByRole('button',{name:'New folder',exact:true}).click();
    assert((await page.getByRole('dialog',{name:'New folder',exact:true}).boundingBox()).width<=440);
    await page.getByLabel('Folder name').fill('Family Photos');
    await page.getByLabel('Folder name').press('Enter');
    const folder=page.getByRole('navigation',{name:'Media folders'}).getByRole('link',{name:'Family Photos 0 files',exact:true});
    await folder.waitFor();
    await folder.click();
    const afterFolder=await page.getByRole('navigation',{name:'Folder path',exact:true}).boundingBox();
    assert.equal(Math.round(afterFolder.y),Math.round(crumbs.y),'Filter info must not move breadcrumbs');
    await page.getByRole('link',{name:'Media home',exact:true}).click();
    const first=page.locator('[data-media-id="test-file"]'),second=page.locator('[data-media-id="second"]');
    let a=await first.boundingBox(),b=await second.boundingBox(),f=await folder.boundingBox();
    assert(Math.abs(a.width-f.width)<2);
    await page.mouse.move(a.x-3,a.y+a.height+3);await page.mouse.down();
    await page.mouse.move(b.x+b.width-2,b.y+8,{steps:8});await page.mouse.up();
    assert.equal(await page.getByRole('checkbox',{checked:true}).count(),2);
    a=await first.boundingBox(); b=await second.boundingBox(); f=await folder.boundingBox();
    await page.mouse.move(a.x+50,a.y+50);await page.mouse.down();await page.mouse.move(a.x+65,a.y+65,{steps:3});
    await page.getByRole('status').filter({hasText:'2 files'}).waitFor();
    assert.equal(await page.locator('[data-media-id]').count(),3);
    assert.equal(await page.locator('[data-media-id][data-picked-up="true"]').count(),2);
    await page.waitForTimeout(220);
    assert((await page.locator('[data-media-id="third"]').boundingBox()).x>b.x);
    await page.screenshot({path:'.tmp/media-folder-picked-up.png',fullPage:true});
    await page.mouse.move(f.x+f.width/2,f.y+f.height/2,{steps:8});await page.mouse.up();
    await page.waitForFunction(()=>window.assets[0].folder==='Family Photos' && window.assets[1].folder==='Family Photos');
    assert.equal(await page.evaluate(()=>window.moves),1);
    await page.getByRole('navigation',{name:'Media folders'}).getByRole('link',{name:'Family Photos 2 files',exact:true}).click();
    await page.getByRole('button',{name:'View details for Garden.jpg'}).waitFor();
    await page.getByRole('button',{name:'New folder',exact:true}).click();
    await page.getByLabel('Folder name').fill('Summer Memories');await page.getByLabel('Folder name').press('Enter');
    assert.equal(await page.evaluate(()=>window.filters.folder),'Family Photos');
    await page.getByRole('link',{name:'Summer Memories 0 files',exact:true}).waitFor();
    assert.equal(await page.getByRole('link',{name:'empty folder 0 files',exact:true}).count(),0);
    await page.screenshot({path:'.tmp/media-folder-fixed-desktop.png',fullPage:true});
    await page.evaluate(()=>window.failMove=true);
    async function dragFile(){
      const from=await page.getByRole('button',{name:'View details for Garden.jpg'}).boundingBox();
      const to=await page.getByRole('link',{name:'Summer Memories 0 files',exact:true}).boundingBox();
      await page.mouse.move(from.x+50,from.y+50);await page.mouse.down();await page.mouse.move(from.x+65,from.y+65,{steps:3});
      await page.mouse.move(to.x+50,to.y+50,{steps:8});
    }
    await dragFile();await page.mouse.up();
    await page.waitForFunction(()=>window.lastNotice.includes('could not be moved'));
    await page.getByRole('button',{name:'View details for Garden.jpg'}).waitFor();
    assert.equal(await page.evaluate(()=>window.assets[0].folder),'Family Photos');
    await dragFile();await page.keyboard.press('Escape');await page.mouse.up();
    await page.getByRole('button',{name:'View details for Garden.jpg'}).waitFor();
    assert.equal(await page.evaluate(()=>window.moves),2);
    assert.equal(await page.getByRole('button',{name:'Information about Garden.jpg',exact:true}).count(),0);
    await page.getByLabel('More actions for Garden.jpg',{exact:true}).click();
    const fileActions=page.getByRole('group',{name:'Actions for Garden.jpg',exact:true});
    assert.deepEqual(await fileActions.getByRole('button').allTextContents(),['Rename','Move','Details','Delete']);
    await fileActions.getByRole('button',{name:'Details',exact:true}).click();
    const details=page.getByRole('dialog',{name:'File details',exact:true});await details.waitFor();
    assert.equal(await details.getByLabel('Filename',{exact:true}).inputValue(),'Garden.jpg');
    const previewBottom=await details.locator('img').first().evaluate(node=>node.parentElement.getBoundingClientRect().bottom);
    const saveBounds=await details.getByRole('button',{name:'Save changes',exact:true}).boundingBox();
    assert(Math.abs(saveBounds.y+saveBounds.height-previewBottom)<2,'Actions align with the preview bottom');
    for(const label of ['Editorial details','Accessibility']) {
      const disclosure=details.locator('details').filter({has:page.locator('summary').filter({hasText:label})});
      assert.equal(await disclosure.evaluate(node=>getComputedStyle(node).borderTopWidth),'0px');
      assert((await disclosure.boundingBox()).height<=44,'Collapsed details stay compact');
    }
    await details.screenshot({path:'.tmp/media-inspector-collapsed.png'});
    assert.equal(await details.locator('dl').count(),0);
    assert.equal(await details.getByText('Usage context',{exact:true}).count(),0);
    assert.equal(await details.getByText('Focal point',{exact:true}).count(),0);
    assert.equal(await details.getByText('Private delivery',{exact:true}).count(),0);
    assert.equal(await details.getByRole('button',{name:'Use as hero',exact:true}).count(),0);
    await details.getByRole('button',{name:'Information about Garden.jpg'}).click();
    const info=page.getByRole('dialog',{name:'File information',exact:true});await info.waitFor();
    assert(await info.getByText('300 × 200',{exact:true}).isVisible());
    await page.keyboard.press('Escape');assert(await details.isVisible());
    const tagInput=details.getByRole('textbox',{name:'Tags',exact:true});await tagInput.click();
    const choices=details.getByRole('group',{name:'Available tags'});
    assert.equal(await choices.locator('button').first().textContent(),'New Tag');
    await choices.getByRole('checkbox',{name:'Venue',exact:true}).check();assert(await choices.isVisible());
    await tagInput.fill('gar');assert.equal(await choices.getByRole('checkbox').count(),1);
    await choices.getByRole('checkbox',{name:'Garden',exact:true}).check();
    await choices.getByRole('button',{name:'New Tag',exact:true}).click();
    const newTag=page.getByRole('dialog',{name:'New tag',exact:true});await newTag.getByLabel('Tag name').fill('Events');
    await newTag.getByLabel('Tag name').press('Enter');
    await tagInput.click();assert(await choices.getByRole('checkbox',{name:'Events',exact:true}).isChecked());
    await details.getByLabel('Filename',{exact:true}).fill('Garden updated.jpg');
    const beforeSave = await page.evaluate(() => ({ url: location.href, filters: JSON.stringify(window.filters) }));
    await details.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.waitForFunction(()=>window.savedMetadata?.filename==='Garden updated.jpg');
    await page.waitForFunction(()=>window.lastNotice==='File details saved.');
    assert(await details.isVisible(), 'saving keeps the file details open');
    assert.deepEqual(await page.evaluate(() => ({ url: location.href, filters: JSON.stringify(window.filters) })), beforeSave);
    assert.deepEqual(await page.evaluate(()=>window.savedMetadata.tags.split(',')),['Venue','Garden','Events']);
    assert.equal(await page.evaluate(()=>window.savedMetadata.focalPointX),'0.5');
    await details.getByRole('button',{name:'Close asset details',exact:true}).click();
    await page.getByRole('button',{name:'View details for Garden updated.jpg',exact:true}).click();
    await details.getByLabel('Filename',{exact:true}).fill('Garden.jpg');
    await details.getByRole('button',{name:'Save changes',exact:true}).click();
    await page.waitForFunction(()=>window.savedMetadata.filename==='Garden.jpg');
    assert.equal(await details.getByLabel('Alt text',{exact:true}).isVisible(),false);
    await details.locator('summary').filter({hasText:'Editorial details'}).click();
    await details.locator('summary').filter({hasText:'Accessibility'}).click();
    assert.equal(await details.getByLabel('Caption',{exact:true}).evaluate(n=>getComputedStyle(n).resize),'none');
    await details.getByRole('button',{name:'Delete',exact:true}).click();
    const deleteDialog=page.getByRole('dialog',{name:'Delete file',exact:true});await deleteDialog.waitFor();
    await deleteDialog.getByRole('button',{name:'Cancel',exact:true}).click();
    assert(await details.isVisible());
    await page.evaluate(()=>{window.assets.find(asset=>asset.id==='test-file').usageCount=2;window.render()});
    assert.equal(await details.getByText('This file is in use. Remove its references before deleting it.',{exact:true}).count(),0);
    await details.getByRole('button',{name:'Delete',exact:true}).click();
    await deleteDialog.getByText('This file is in use. Remove its references before deleting it.',{exact:true}).waitFor();
    assert(await deleteDialog.getByRole('button',{name:'Delete',exact:true}).isDisabled());
    await deleteDialog.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.evaluate(()=>{window.assets.find(asset=>asset.id==='test-file').usageCount=0;window.render()});
    await details.screenshot({path:'.tmp/media-inspector-updated.png'});

    const body=details.locator(':scope > .ui-dialog-body');
    assert(await body.evaluate(el=>el.scrollHeight>el.clientHeight));
    const bounds=await details.boundingBox(),inner=await body.boundingBox();
    assert(inner.x>bounds.x && inner.x+inner.width<bounds.x+bounds.width);
    await body.evaluate(el=>el.scrollTop=el.scrollHeight);
    await page.keyboard.press('Escape');
    await page.getByRole('button',{name:'List view',exact:true}).click();
    if(await page.getByRole('button',{name:'Clear selection',exact:true}).count()) await page.getByRole('button',{name:'Clear selection',exact:true}).click();
    await page.getByRole('checkbox',{name:'Select Second.jpg',exact:true}).focus();await page.keyboard.press('Space');
    assert(await page.getByRole('checkbox',{name:'Select Second.jpg',exact:true}).isChecked());
    await page.getByLabel('Move selected files to folder').selectOption('folder:Family Photos/Summer Memories');
    await page.waitForFunction(()=>window.moves===3);
    await page.getByRole('button',{name:'View details for Second.jpg'}).waitFor();
    await page.getByRole('button',{name:'Grid view',exact:true}).click();
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('link',{name:'Summer Memories 0 files',exact:true}).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('heading',{name:'No assets in this directory'}).waitFor();
    const directoryEmpty=page.locator('.ui-media-directory-empty');
    const emptyBounds=await directoryEmpty.boundingBox();
    const uploadBounds=await directoryEmpty.getByRole('button',{name:'Upload',exact:true}).boundingBox();
    assert(Math.abs((emptyBounds.x+emptyBounds.width/2)-(uploadBounds.x+uploadBounds.width/2))<2);
    await page.getByRole('link',{name:'Back to parent folder',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.filters.folder),'Family Photos');
    await page.getByRole('link',{name:'Summer Memories 0 files',exact:true}).click();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth));
    await page.screenshot({path:'.tmp/media-folder-fixed-mobile.png',fullPage:true});
    await page.getByRole('button',{name:'New folder',exact:true}).click();
    assert((await page.getByRole('dialog',{name:'New folder',exact:true}).boundingBox()).width<=358);
    await page.screenshot({path:'.tmp/media-folder-modal-mobile.png',fullPage:true});
    await page.keyboard.press('Escape');
    await page.getByRole('link',{name:'Media home',exact:true}).click();
    await page.setViewportSize({width:1280,height:900});
    async function menu(name,action){
      await page.getByLabel('More actions for '+name,{exact:true}).click();
      assert.equal(await page.getByRole('dialog').count(),0);
      await page.getByRole('group',{name:'Actions for '+name,exact:true}).getByRole('button',{name:action,exact:true}).click();
    }
    await menu('Third.jpg','Rename');
    await page.getByRole('dialog',{name:'Rename file'}).getByLabel('Name',{exact:true}).fill('Third Photo.jpg');
    await page.getByRole('dialog',{name:'Rename file'}).getByLabel('Name',{exact:true}).press('Enter');
    await page.getByRole('button',{name:'View details for Third Photo.jpg'}).waitFor();
    await menu('Third Photo.jpg','Move');
    await page.getByLabel('Destination folder').selectOption('empty folder');
    await page.getByRole('dialog',{name:'Move file'}).getByRole('button',{name:'Move',exact:true}).click();
    await page.getByRole('alert').waitFor();
    await page.evaluate(()=>window.failMove=false);
    await page.getByRole('dialog',{name:'Move file'}).getByRole('button',{name:'Move',exact:true}).click();
    await page.getByRole('link',{name:'empty folder 1 file',exact:true}).waitFor();
    await menu('empty folder','Rename');
    await page.getByRole('dialog',{name:'Rename folder'}).getByLabel('Name',{exact:true}).fill('Other Photos');
    await page.getByRole('button',{name:'Save name',exact:true}).click();
    await page.getByRole('link',{name:'Other Photos 1 file',exact:true}).waitFor();
    await menu('Other Photos','Delete');
    assert.equal(await page.getByRole('dialog',{name:'Delete folder'}).getByLabel('Move contents to').inputValue(),'');
    assert.equal(await page.getByRole('dialog',{name:'Delete folder'}).getByText(/must be empty/).count(),0);
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await menu('Other Photos','Move');
    assert.equal(await page.getByLabel('Destination folder').locator('option[value="Other Photos"]').count(),0);
    await page.getByLabel('Destination folder').selectOption('Family Photos');
    await page.getByRole('dialog',{name:'Move folder'}).getByRole('button',{name:'Move',exact:true}).click();
    await page.waitForFunction(()=>window.assets.find(a=>a.id==='third').folder==='Family Photos/Other Photos');
    await page.getByRole('link',{name:'Family Photos 3 files',exact:true}).click();
    await page.getByRole('link',{name:'Other Photos 1 file',exact:true}).click();
    await menu('Third Photo.jpg','Delete');
    await page.getByRole('button',{name:'Cancel',exact:true}).click();
    await page.getByRole('button',{name:'View details for Third Photo.jpg'}).waitFor();
    await page.getByRole('button',{name:'View details for Third Photo.jpg',exact:true}).click();
    await page.getByRole('dialog',{name:'File details',exact:true}).getByRole('button',{name:'Delete',exact:true}).click();
    await page.getByRole('dialog',{name:'Delete file'}).getByRole('button',{name:'Delete',exact:true}).click();
    await page.waitForFunction(()=>!window.assets.some(a=>a.id==='third'));
    await page.getByRole('link',{name:'Back to parent folder',exact:true}).click();
    await menu('Summer Memories','Delete');
    await page.getByRole('dialog',{name:'Delete folder'}).getByRole('button',{name:'Delete',exact:true}).click();
    await page.waitForFunction(()=>!window.folders.some(f=>f.name.endsWith('/Summer Memories')));
    await page.setViewportSize({width:390,height:844});
    await page.getByLabel('More actions for Garden.jpg',{exact:true}).focus();await page.keyboard.press('Enter');
    const menuBounds=await page.getByRole('group',{name:'Actions for Garden.jpg'}).boundingBox();assert(menuBounds.x>=0 && menuBounds.x+menuBounds.width<=390);
    await page.screenshot({path:'.tmp/media-card-menu-mobile.png',fullPage:true});
    await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('group',{name:'Actions for Garden.jpg'}).count(),0);
    await page.setViewportSize({width:1280,height:900});
    const transfer=await page.evaluateHandle(()=>{const data=new DataTransfer();data.items.add(new File(['<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>'],'Dropped.svg',{type:'image/svg+xml'}));return data;});
    const uploadTarget=page.locator('button[data-folder-path="Family Photos/Other Photos"]');
    await uploadTarget.dispatchEvent('dragover',{dataTransfer:transfer});
    assert.equal(await uploadTarget.getAttribute('data-drop-active'),'true');
    await page.getByRole('status').filter({hasText:'Drop to upload to Family Photos/Other Photos'}).waitFor();
    await page.screenshot({path:'.tmp/media-external-drop-folder.png',fullPage:true});
    await uploadTarget.dispatchEvent('drop',{dataTransfer:transfer});
    const uploader=page.getByRole('dialog',{name:'Upload media to Family Photos/Other Photos',exact:true});
    await uploader.waitFor();
    await uploader.getByLabel('Image description for Dropped.svg').fill('Test image');
    await uploader.getByRole('button',{name:'Upload 1 file',exact:true}).click();
    await page.waitForFunction(()=>window.uploads?.length===1);
    assert.deepEqual(await page.evaluate(()=>window.uploads[0]),{name:'Dropped.svg',folder:'Family Photos/Other Photos',alt:'Test image'});
    await uploader.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByRole('heading',{name:'Media',exact:true}).dispatchEvent('drop',{dataTransfer:transfer});
    const currentUploader=page.getByRole('dialog',{name:'Upload media to Family Photos',exact:true});await currentUploader.waitFor();
    await currentUploader.getByLabel('Image description for Dropped.svg').fill('Current folder');
    await currentUploader.getByRole('button',{name:'Upload 1 file',exact:true}).click();
    await page.waitForFunction(()=>window.uploads?.length===2);
    assert.equal(await page.evaluate(()=>window.uploads[1].folder),'Family Photos');
    await currentUploader.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByRole('link',{name:'Media home',exact:true}).click();
    await page.getByRole('heading',{name:'Media',exact:true}).dispatchEvent('drop',{dataTransfer:transfer});
    const homeUploader=page.getByRole('dialog',{name:'Upload media',exact:true});await homeUploader.waitFor();
    await homeUploader.getByLabel('Image description for Dropped.svg').fill('Home folder');
    await homeUploader.getByRole('button',{name:'Upload 1 file',exact:true}).click();
    await page.waitForFunction(()=>window.uploads?.length===3);
    assert.equal(await page.evaluate(()=>window.uploads[2].folder),'');
    await homeUploader.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByRole('button',{name:'Upload',exact:true}).click();
    const videoUploader=page.getByRole('dialog',{name:'Upload media',exact:true});
    await videoUploader.getByLabel('Choose images or videos to upload').setInputFiles({name:'Tour.mp4',mimeType:'video/mp4',buffer:Buffer.from('fixture video')});
    assert.equal(await videoUploader.getByRole('textbox',{name:'Image description for Tour.mp4'}).count(),0);
    await videoUploader.getByRole('button',{name:'Upload 1 file',exact:true}).click();
    await page.waitForFunction(()=>window.uploads?.length===4);
    assert.equal(await page.evaluate(()=>window.uploads[3].name),'Tour.mp4');
    await videoUploader.getByRole('button',{name:'Done',exact:true}).click();
    await page.getByRole('button',{name:/^Filters/}).click();
    assert.equal(await page.getByLabel('Asset type',{exact:true}).locator('option[value="video"]').textContent(),'Videos');
    await page.getByLabel('Asset type',{exact:true}).selectOption('video');
    await page.waitForFunction(()=>document.querySelectorAll('[data-media-id]').length===0);
    await page.evaluate(()=>{window.filters.kind='all';window.filters.folder='';window.folders.push({name:'Remove me',count:1},{name:'Remove me/Child',count:0});window.assets.push({...window.assets[0],id:'migration',filename:'Keep.jpg',folder:'Remove me/Child'});window.render()});
    await menu('Remove me','Delete');
    const migrateDialog=page.getByRole('dialog',{name:'Delete folder'});
    assert.equal(await migrateDialog.getByLabel('Move contents to').locator('option[value="Remove me/Child"]').count(),0);
    await migrateDialog.getByLabel('Move contents to').selectOption('Family Photos');
    await migrateDialog.getByRole('button',{name:'Delete',exact:true}).click();
    await page.waitForFunction(()=>window.assets.find(a=>a.id==='migration').folder==='Family Photos/Child');
    assert.equal(await page.evaluate(()=>window.folders.some(f=>f.name==='Remove me')),false);
    await transfer.dispose();
    }
    await page.evaluate(()=>{window.filters={...window.filters,folder:'Slow',scope:'all',kind:'all',q:'',tag:''};window.assets=[{...window.assets[0],id:'slow-file',filename:'Slow.jpg',folder:'Slow',mimeType:'image/jpeg',displayUrl:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/%3E'}];window.render()});
    await page.locator('[data-media-id="slow-file"]').waitFor();
    assert.equal(await page.getByRole('group',{name:'Active filters',exact:true}).count(),0,'Folder navigation alone is not an active filter');
    assert.equal(await page.getByRole('button',{name:'Filters',exact:true}).count(),1);
    await page.getByRole('button',{name:'Filters',exact:true}).click();
    await page.getByLabel('Folder',{exact:true}).selectOption('empty folder');
    await page.getByRole('group',{name:'Active filters',exact:true}).getByRole('button',{name:/Folder: empty folder/}).waitFor();
    await page.getByRole('group',{name:'Active filters',exact:true}).getByRole('button',{name:'Clear all',exact:true}).click();
    await page.waitForFunction(()=>window.filters.folder==='');
    await page.evaluate(()=>{window.filters={...window.filters,folder:'Slow',folderFilter:false,q:'Garden'};window.render()});
    await page.getByRole('group',{name:'Active filters',exact:true}).getByRole('button',{name:/Search: Garden/}).waitFor();
    await page.getByRole('group',{name:'Active filters',exact:true}).getByRole('button',{name:'Clear all',exact:true}).click();
    await page.waitForFunction(()=>window.filters.folder==='Slow'&&!window.filters.q);
    pendingMarkup=(await page.content()).replace(/src="data:image[^"]*"/g,'src="/slow-preview.webp"');
    const noScript=await browser.newContext({javaScriptEnabled:false});
    const unhydrated=await noScript.newPage();
    await unhydrated.goto('http://127.0.0.1:'+server.address().port+'/pending-folder',{waitUntil:'domcontentloaded'});
    assert(previewStarted,'Thumbnail request is pending');
    const back=unhydrated.getByRole('link',{name:'Back to parent folder',exact:true});
    assert.equal(await back.getAttribute('href'),'/admin/modules/media');
    await back.click({timeout:2000});
    await unhydrated.waitForURL('**/admin/modules/media',{waitUntil:'domcontentloaded',timeout:2000});
    assert(previewCanceled,'Leaving the folder cancels its unfinished thumbnail');
    await noScript.close();
    assert.deepEqual(errors,[]); console.log(process.argv.includes('--navigation-only') ? 'PASS: native Back works without JavaScript while thumbnails are pending and cancels unfinished images.' : 'PASS: Media regression checks and native navigation before thumbnail loading.');
  } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
