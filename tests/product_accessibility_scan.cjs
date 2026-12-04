'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {chromium}=require('playwright');
const [origin,axeFile,output]=process.argv.slice(2);
async function contrastSample(page,selector) {
  const element=page.locator(selector).first();
  const text=await element.evaluate(e=>{
    const s=getComputedStyle(e);
    if (e.closest('[aria-hidden="true"]') || e.matches(':disabled')) return null;
    let opacity=1; for(let n=e;n;n=n.parentElement) opacity*=Number(getComputedStyle(n).opacity);
    const box=e.getBoundingClientRect();
    const lines=[...e.getClientRects()].filter(r=>r.width>1 && r.height>1).map(r=>({
      x:(r.left-box.left)/box.width,y:(r.top-box.top)/box.height,w:r.width/box.width,h:r.height/box.height
    }));
    return {foreground:s.color,fontSize:parseFloat(s.fontSize),weight:Number(s.fontWeight),opacity,lines};
  });
  if (!text) return null;
  // Remove only text fill for this frame, retaining the real gradient, native control and pseudo-element paints.
  const png=await element.screenshot({animations:'disabled',style:'*, *::before, *::after { -webkit-text-fill-color: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; }'});
  return page.evaluate(async ({png,text})=>{
    const img=new Image();img.src='data:image/png;base64,'+png;await img.decode();
    const canvas=document.createElement('canvas');canvas.width=img.width;canvas.height=img.height;
    const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);
    const fg=text.foreground.match(/[\d.]+/g).map(Number),alpha=(fg[3]??1)*text.opacity;
    function luminance(rgb) {
      const [r,g,b]=rgb.map(value=>{const v=value/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});
      return .2126*r+.7152*g+.0722*b;
    }
    const ratios=[];
    for(const line of text.lines)for(const x of [.14,.28,.42,.56,.70])for(const y of [.3,.5,.7]) {
      const px=Math.floor((line.x+line.w*x)*img.width),py=Math.floor((line.y+line.h*y)*img.height);
      const b=Array.from(ctx.getImageData(px,py,1,1).data).slice(0,3);
      const fore=luminance(b.map((value,i)=>value*(1-alpha)+fg[i]*alpha)),back=luminance(b);
      ratios.push((Math.max(fore,back)+.05)/(Math.min(fore,back)+.05));
    }
    const required=text.fontSize>=24 || (text.weight>=700 && text.fontSize>=18.6667)?3:4.5;
    return {sampleMinimum:Number(Math.min(...ratios).toFixed(3)),required,points:ratios.length,foreground:text.foreground};
  },{png:png.toString('base64'),text});
}
async function scan(page,name,log) {
  const result=await page.evaluate(()=>axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']},resultTypes:['violations','incomplete']}));
  const issues=result.violations.map(rule=>({id:rule.id,impact:rule.impact,help:rule.helpUrl,
    nodes:rule.nodes.map(item=>({selector:item.target,description:item.failureSummary}))}));
  log[name]={passedRules:result.passes.length,violations:issues,requiresHumanReview:result.incomplete.map(rule=>({id:rule.id,nodes:rule.nodes.map(item=>({selector:item.target,reason:item.failureSummary}))})),time:result.timestamp};
  const samples=[];
  for(const rule of result.incomplete.filter(item=>item.id==='color-contrast'))for(const node of rule.nodes){
    if(node.target.length!==1 || typeof node.target[0]!=='string')continue;
    const sample=await contrastSample(page,node.target[0]);
    if(sample)samples.push({selector:node.target[0],...sample});
  }
  log[name].renderedTextSamples=samples;
  console.log(name,issues.map(rule=>rule.id+' '+rule.nodes.length).join(', ') || '0 automated violations');
}
async function main() {
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true});
  const log={engine:browser.version(),axe:null};
  try {
    for(const width of [390,1360]) {
      const ctx=await browser.newContext({viewport:{width,height:850},serviceWorkers:'block'});
      const p=await ctx.newPage();
      await p.goto(new URL('evidence-review.html',origin).href);
      await p.locator('.daily-question').first().waitFor();
      await p.addScriptTag({path:axeFile});log.axe=await p.evaluate(()=>axe.version);
      await scan(p,'finance-home-'+width,log);
      await p.locator('#report-example').click();await p.locator('#notebook-save').waitFor();
      await scan(p,'finance-answer-'+width,log);
      await p.locator('#notebook-save').click();await p.locator('#notebook-open').click();
      await scan(p,'finance-notebook-'+width,log);
      await p.goto(new URL('splitagent.html',origin).href);await p.locator('#add-first-member').waitFor();
      await p.addScriptTag({path:axeFile});
      await scan(p,'split-home-'+width,log);
      await p.locator('#open-receipt').click();await p.locator('#receipt-text').fill('Dinner 38.50\nTOTAL AUD 38.50');
      await scan(p,'split-receipt-'+width,log);
      await p.locator('#close-receipt').click();await p.locator('#manual').click();
      await scan(p,'split-draft-'+width,log);
      await ctx.close();
    }
    await fs.writeFile(path.resolve(output),JSON.stringify(log,null,2),'utf8');
  } finally {await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
